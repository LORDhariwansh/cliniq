import React, { useEffect, useRef, useState } from 'react';
import {
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  ShieldCheck,
  Video,
  VideoOff,
} from 'lucide-react';
import { hydrateRuntimeSupabaseConfig, requireSupabase } from '../../lib/supabase';
import { formatCallDuration } from '../../lib/phase6Helpers';
import { Button } from '../ui/Button';

interface ChatMsg {
  id: string;
  sender: string;
  text: string;
  time: string;
}

interface WebRtcVideoRoomProps {
  roomCode: string;
  role: 'DOCTOR' | 'PATIENT';
  participantName: string;
  peerDisplayName: string;
  onEndCall?: (durationSeconds: number) => void;
}

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export const WebRtcVideoRoom: React.FC<WebRtcVideoRoomProps> = ({
  roomCode,
  role,
  participantName,
  peerDisplayName,
  onEndCall,
}) => {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const channelRef = useRef<any | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);

  const [connState, setConnState] = useState<'INITIALIZING' | 'WAITING' | 'CONNECTED' | 'ENDED' | 'MEDIA_ERROR'>('INITIALIZING');
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [chatInput, setChatInput] = useState('');
  const [messages, setMessages] = useState<ChatMsg[]>([]);

  useEffect(() => {
    if (connState !== 'CONNECTED') return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [connState]);

  useEffect(() => {
    let active = true;

    const cleanup = () => {
      try {
        localStreamRef.current?.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
      try {
        pcRef.current?.close();
      } catch {
        // ignore
      }
      if (channelRef.current) {
        try {
          const client = requireSupabase();
          void client.removeChannel(channelRef.current);
        } catch {
          // ignore
        }
      }
    };

    const initRoom = async () => {
      try {
        await hydrateRuntimeSupabaseConfig();
        const client = requireSupabase();

        // Acquire local camera + microphone (graceful audio-only fallback)
        let stream: MediaStream | null = null;
        if (navigator.mediaDevices?.getUserMedia) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
          } catch {
            try {
              stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
              setCamEnabled(false);
              setMediaNotice('Camera unavailable — continuing with audio + chat mode.');
            } catch {
              setMicEnabled(false);
              setCamEnabled(false);
              setMediaNotice('Camera/microphone permission unavailable — room active in chat/signaling mode.');
            }
          }
        }

        if (!active) {
          stream?.getTracks().forEach((t) => t.stop());
          return;
        }

        localStreamRef.current = stream;
        if (localVideoRef.current && stream) {
          localVideoRef.current.srcObject = stream;
        }

        const pc = new RTCPeerConnection(ICE_CONFIG);
        pcRef.current = pc;

        if (stream) {
          stream.getTracks().forEach((track) => {
            pc.addTrack(track, stream as MediaStream);
          });
        }

        pc.ontrack = (ev) => {
          if (remoteVideoRef.current && ev.streams?.[0]) {
            remoteVideoRef.current.srcObject = ev.streams[0];
          }
          setConnState('CONNECTED');
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            setConnState('CONNECTED');
          } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
            setConnState((prev) => (prev === 'ENDED' ? 'ENDED' : 'WAITING'));
          }
        };

        const channel = client.channel(`telemed-room-${roomCode}`, {
          config: { broadcast: { self: false } },
        });
        channelRef.current = channel;

        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            void channel.send({
              type: 'broadcast',
              event: 'signal',
              payload: { kind: 'ice', from: role, candidate: ev.candidate.toJSON() },
            });
          }
        };

        const flushIceQueue = async () => {
          while (pendingIceRef.current.length > 0 && pc.remoteDescription) {
            const cand = pendingIceRef.current.shift();
            if (cand) {
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
          }
        };

        channel.on('broadcast', { event: 'signal' }, async ({ payload }: any) => {
          if (!payload || payload.from === role) return;
          if (payload.kind === 'peer-ready' && role === 'DOCTOR') {
            const offer = await pc.createOffer({
              offerToReceiveAudio: true,
              offerToReceiveVideo: true,
            });
            await pc.setLocalDescription(offer);
            await channel.send({
              type: 'broadcast',
              event: 'signal',
              payload: { kind: 'offer', from: role, sdp: offer },
            });
          } else if (payload.kind === 'doctor-ready' && role === 'PATIENT') {
            await channel.send({
              type: 'broadcast',
              event: 'signal',
              payload: { kind: 'peer-ready', from: role },
            });
          } else if (payload.kind === 'offer' && role === 'PATIENT' && payload.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
            await flushIceQueue();
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await channel.send({
              type: 'broadcast',
              event: 'signal',
              payload: { kind: 'answer', from: role, sdp: answer },
            });
          } else if (payload.kind === 'answer' && role === 'DOCTOR' && payload.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
            await flushIceQueue();
          } else if (payload.kind === 'ice' && payload.candidate) {
            if (pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
            } else {
              pendingIceRef.current.push(payload.candidate);
            }
          } else if (payload.kind === 'chat' && payload.text) {
            setMessages((prev) => [
              ...prev,
              {
                id: `${Date.now()}-${Math.random()}`,
                sender: String(payload.sender || peerDisplayName),
                text: String(payload.text),
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              },
            ]);
          } else if (payload.kind === 'call-ended') {
            setConnState('ENDED');
          }
        });

        channel.subscribe((status: string) => {
          if (status === 'SUBSCRIBED' && active) {
            setConnState('WAITING');
            void channel.send({
              type: 'broadcast',
              event: 'signal',
              payload: {
                kind: role === 'DOCTOR' ? 'doctor-ready' : 'peer-ready',
                from: role,
              },
            });
          }
        });
      } catch (err: any) {
        if (active) {
          setConnState('MEDIA_ERROR');
          setMediaNotice(err?.message || 'Unable to initialize WebRTC session');
        }
      }
    };

    void initRoom();

    return () => {
      active = false;
      cleanup();
    };
  }, [roomCode, role, peerDisplayName]);

  const toggleMic = () => {
    const tracks = localStreamRef.current?.getAudioTracks() || [];
    const next = !micEnabled;
    tracks.forEach((t) => {
      t.enabled = next;
    });
    setMicEnabled(next);
  };

  const toggleCam = () => {
    const tracks = localStreamRef.current?.getVideoTracks() || [];
    const next = !camEnabled;
    tracks.forEach((t) => {
      t.enabled = next;
    });
    setCamEnabled(next);
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text || !channelRef.current) return;
    await channelRef.current.send({
      type: 'broadcast',
      event: 'signal',
      payload: { kind: 'chat', from: role, sender: participantName, text },
    });
    setMessages((prev) => [
      ...prev,
      {
        id: `${Date.now()}`,
        sender: 'You',
        text,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
    setChatInput('');
  };

  const handleEndCall = async () => {
    if (channelRef.current) {
      await channelRef.current
        .send({
          type: 'broadcast',
          event: 'signal',
          payload: { kind: 'call-ended', from: role },
        })
        .catch(() => {});
    }
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    pcRef.current?.close();
    setConnState('ENDED');
    onEndCall?.(elapsedSeconds);
  };

  return (
    <div className="bg-slate-950 rounded-3xl overflow-hidden border border-slate-800 text-white grid grid-cols-1 lg:grid-cols-12">
      <div className="lg:col-span-8 p-4 sm:p-5 flex flex-col justify-between gap-4 min-h-[420px]">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 font-mono font-bold">
              {roomCode}
            </span>
            <span
              className={`px-2.5 py-1 rounded-full font-bold ${
                connState === 'CONNECTED'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                  : connState === 'ENDED'
                    ? 'bg-slate-700 text-slate-300'
                    : 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
              }`}
            >
              {connState === 'CONNECTED'
                ? `Live • ${formatCallDuration(elapsedSeconds)}`
                : connState === 'WAITING'
                  ? `Waiting for ${peerDisplayName}...`
                  : connState === 'ENDED'
                    ? 'Session Ended'
                    : connState === 'MEDIA_ERROR'
                      ? 'Connection Warning'
                      : 'Connecting Securely...'}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
            <ShieldCheck className="w-3.5 h-3.5" /> Encrypted P2P WebRTC (DTLS-SRTP)
          </span>
        </div>

        {mediaNotice && (
          <div className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-200 text-xs">
            {mediaNotice}
          </div>
        )}

        <div className="relative flex-1 bg-slate-900 rounded-2xl overflow-hidden flex items-center justify-center min-h-[280px]">
          <video ref={remoteVideoRef} autoPlay playsInline className="w-full h-full object-cover" />
          {connState !== 'CONNECTED' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-slate-900/80">
              <div className="w-14 h-14 rounded-full bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center mb-3">
                <Video className="w-6 h-6 text-indigo-300" />
              </div>
              <p className="font-bold text-sm">{peerDisplayName}</p>
              <p className="text-xs text-slate-400 mt-1">
                {connState === 'ENDED'
                  ? 'Call disconnected.'
                  : 'Keep this window open — video connects automatically once both clinician and patient join.'}
              </p>
            </div>
          )}

          <div className="absolute bottom-3 right-3 w-36 sm:w-44 aspect-video rounded-xl overflow-hidden border-2 border-slate-700 bg-slate-800 shadow-lg">
            <video ref={localVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
            <span className="absolute bottom-1 left-1.5 px-1.5 py-0.5 rounded bg-slate-950/75 text-[10px] font-semibold">
              You ({role === 'DOCTOR' ? 'Doctor' : 'Patient'})
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button
            type="button"
            variant={micEnabled ? 'outline' : 'danger'}
            size="sm"
            onClick={toggleMic}
            leftIcon={micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          >
            {micEnabled ? 'Mute Mic' : 'Mic Off'}
          </Button>
          <Button
            type="button"
            variant={camEnabled ? 'outline' : 'danger'}
            size="sm"
            onClick={toggleCam}
            leftIcon={camEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
          >
            {camEnabled ? 'Camera On' : 'Camera Off'}
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={handleEndCall}
            leftIcon={<PhoneOff className="w-4 h-4" />}
          >
            End Video Consult
          </Button>
        </div>
      </div>

      <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-800 bg-slate-900/70 flex flex-col max-h-[460px]">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center gap-2 text-xs font-bold text-slate-200">
          <MessageSquare className="w-4 h-4 text-indigo-400" />
          <span>In-Call Consultation Chat</span>
        </div>
        <div className="flex-1 p-4 space-y-2.5 overflow-y-auto text-xs">
          {messages.length === 0 ? (
            <p className="text-slate-500 text-center py-6">Send instructions or links live during the consult.</p>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`p-2.5 rounded-xl max-w-[90%] ${
                  m.sender === 'You' ? 'bg-indigo-600/30 border border-indigo-500/40 ml-auto' : 'bg-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 mb-0.5">
                  <span className="font-bold text-slate-200">{m.sender}</span>
                  <span>{m.time}</span>
                </div>
                <p className="text-slate-100">{m.text}</p>
              </div>
            ))
          )}
        </div>
        <form onSubmit={handleSendChat} className="p-3 border-t border-slate-800 flex gap-2">
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder="Type message to participant..."
            className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400"
          />
          <Button type="submit" size="sm" leftIcon={<Send className="w-3.5 h-3.5" />}>
            Send
          </Button>
        </form>
      </div>
    </div>
  );
};
