import React, { useMemo, useRef, useEffect, useState } from 'react';
import {
  Bot,
  CheckCheck,
  MessageSquare,
  Send,
  UserCheck,
  CheckCircle2,
  FlaskConical,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  StatusBadge,
} from '../../../components/ui';
import { FilterPanel, SearchBar } from '../../../components/shared';
import { ConversationItem, MessageItem } from '../types';

type InboxFilter = 'ALL' | 'UNREAD' | 'UNASSIGNED' | 'ACTIVE' | 'HUMAN_REQUIRED' | 'RESOLVED';

interface StaffMemberOption {
  id: string;
  full_name: string;
  roles?: string[];
}

interface WhatsAppInboxTabProps {
  conversations: ConversationItem[];
  messages: MessageItem[];
  selectedConvId: string | null;
  onSelectConv: (id: string) => void;
  inboxFilter: InboxFilter;
  onInboxFilterChange: (filter: InboxFilter) => void;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  staffReply: string;
  onStaffReplyChange: (val: string) => void;
  onSendStaffReply: (e: React.FormEvent) => Promise<void>;
  onTakeover: (convId: string) => Promise<void>;
  onResumeAI: (convId: string) => Promise<void>;
  onResolve: (convId: string) => Promise<void>;
  staffList?: StaffMemberOption[];
  onAssignStaff?: (convId: string, staffUserId: string | null) => Promise<void>;
  simMessage: string;
  onSimMessageChange: (val: string) => void;
  onSimulatePatient: (phone?: string, buttonId?: string, text?: string) => Promise<void>;
  isSimulating: boolean;
}

const FILTER_OPTIONS: Array<{ id: InboxFilter; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'UNREAD', label: 'Unread' },
  { id: 'UNASSIGNED', label: 'Unassigned' },
  { id: 'ACTIVE', label: 'Active' },
  { id: 'HUMAN_REQUIRED', label: 'Waiting for Human' },
  { id: 'RESOLVED', label: 'Closed' },
];

export const WhatsAppInboxTab: React.FC<WhatsAppInboxTabProps> = ({
  conversations,
  messages,
  selectedConvId,
  onSelectConv,
  inboxFilter,
  onInboxFilterChange,
  searchQuery,
  onSearchChange,
  staffReply,
  onStaffReplyChange,
  onSendStaffReply,
  onTakeover,
  onResumeAI,
  onResolve,
  staffList = [],
  onAssignStaff,
  simMessage,
  onSimMessageChange,
  onSimulatePatient,
  isSimulating,
}) => {
  const [sendingReply, setSendingReply] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (inboxFilter === 'UNREAD' && (c.unread_count || 0) <= 0) return false;
      if (inboxFilter === 'UNASSIGNED' && c.assigned_to) return false;
      if (inboxFilter === 'ACTIVE' && c.status !== 'ACTIVE' && c.status !== 'OPEN') return false;
      if (inboxFilter === 'HUMAN_REQUIRED' && c.status !== 'HUMAN_REQUIRED') return false;
      if (inboxFilter === 'RESOLVED' && c.status !== 'RESOLVED') return false;
      if (!q) return true;
      const phone = c.phone_number || c.contact_phone || '';
      const name = c.patient_name || c.whatsapp_name || c.contact_name || '';
      const preview = c.last_message_preview || '';
      return (
        name.toLowerCase().includes(q) ||
        phone.toLowerCase().includes(q) ||
        preview.toLowerCase().includes(q)
      );
    });
  }, [conversations, inboxFilter, searchQuery]);

  const selectedConv = useMemo(
    () => conversations.find((c) => c.id === selectedConvId) || null,
    [conversations, selectedConvId],
  );

  const handleSubmitStaffReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffReply.trim()) return;
    setSendingReply(true);
    try {
      await onSendStaffReply(e);
    } finally {
      setSendingReply(false);
    }
  };

  return (
    <div className="space-y-4">
      <FilterPanel>
        <div className="w-full sm:w-72">
          <SearchBar
            value={searchQuery}
            onChange={onSearchChange}
            placeholder="Search name, phone, message..."
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {FILTER_OPTIONS.map((opt) => {
            const active = inboxFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onInboxFilterChange(opt.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </FilterPanel>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[620px] lg:h-[660px]">
        {/* Conversation List */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-200/80 bg-slate-50/70 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Conversations ({filteredConversations.length})
            </h3>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredConversations.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  compact
                  icon={<MessageSquare className="w-5 h-5" />}
                  title="No matching conversations"
                  description="Adjust your filters or simulate a patient message from the AI Assistant tab."
                />
              </div>
            ) : (
              filteredConversations.map((c) => {
                const phone = c.phone_number || c.contact_phone || '';
                const displayName = c.patient_name || c.whatsapp_name || c.contact_name || (phone ? `+${phone}` : 'Patient');
                const stateLabel = c.conversation_state?.state;
                const isSelected = selectedConvId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onSelectConv(c.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      isSelected
                        ? 'bg-blue-50/70 border-l-4 border-l-blue-600'
                        : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-bold text-sm text-slate-900 truncate">{displayName}</span>
                      {c.unread_count > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-600 text-white">
                          {c.unread_count}
                        </span>
                      )}
                    </div>
                    {phone && <p className="text-[11px] font-mono text-slate-500">+{phone}</p>}
                    <p className="text-xs text-slate-600 truncate mt-1">
                      {c.last_message_preview || 'No messages yet'}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      <StatusBadge
                        domain="whatsapp"
                        status={c.status}
                        labelOverride={
                          c.status === 'HUMAN_REQUIRED'
                            ? 'Needs Human'
                            : c.status === 'RESOLVED'
                            ? 'Closed'
                            : c.ai_enabled
                            ? 'AI Active'
                            : 'Staff Chat'
                        }
                      />
                      {stateLabel && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-600">
                          {stateLabel}
                        </span>
                      )}
                      {c.assigned_staff_name ? (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                          {c.assigned_staff_name}
                        </span>
                      ) : c.status === 'HUMAN_REQUIRED' ? (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          Unassigned
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Active Chat Thread */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col overflow-hidden">
          {selectedConv ? (
            <>
              <div className="px-5 py-4 border-b border-slate-200/80 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-extrabold text-base text-slate-900 truncate">
                      {selectedConv.patient_name ||
                        selectedConv.whatsapp_name ||
                        selectedConv.contact_name ||
                        'WhatsApp Contact'}
                    </h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-slate-200 text-slate-600">
                      {(selectedConv.preferred_language || 'en').toUpperCase()}
                    </span>
                    {!selectedConv.ai_enabled && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                        AI Paused • Human Takeover
                      </span>
                    )}
                    {selectedConv.conversation_state?.state && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                        State: {selectedConv.conversation_state.state}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">
                    +{selectedConv.phone_number || selectedConv.contact_phone} • Consent:{' '}
                    {selectedConv.consent_status || 'OPTED_IN'}
                    {selectedConv.handover_reason ? ` • Handover: ${selectedConv.handover_reason}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onAssignStaff && staffList.length > 0 && (
                    <select
                      aria-label="Assign conversation to staff member"
                      value={selectedConv.assigned_to || ''}
                      onChange={(e) => onAssignStaff(selectedConv.id, e.target.value || null)}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                    >
                      <option value="">Unassigned</option>
                      {staffList.map((s) => (
                        <option key={s.id} value={s.id}>
                          Assign: {s.full_name}
                        </option>
                      ))}
                    </select>
                  )}
                  {selectedConv.ai_enabled ? (
                    <Button
                      size="sm"
                      variant="primary"
                      leftIcon={<UserCheck className="w-3.5 h-3.5" />}
                      onClick={() => onTakeover(selectedConv.id)}
                    >
                      Take Over (Pause AI)
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="success"
                      leftIcon={<Bot className="w-3.5 h-3.5" />}
                      onClick={() => onResumeAI(selectedConv.id)}
                    >
                      Resume AI Automation
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                    onClick={() => onResolve(selectedConv.id)}
                  >
                    Close Thread
                  </Button>
                </div>
              </div>

              {/* Timeline */}
              <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-slate-50/70">
                {messages.length === 0 ? (
                  <EmptyState
                    compact
                    title="No messages in this thread"
                    description="Messages exchanged via Meta Cloud API or simulator appear here."
                  />
                ) : (
                  messages.map((m) => {
                    if (m.sender_type === 'SYSTEM') {
                      return (
                        <div key={m.id} className="text-center">
                          <span className="inline-block px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                            {m.message_content}
                          </span>
                        </div>
                      );
                    }
                    const isInbound = m.direction === 'INBOUND';
                    const isAi = m.sender_type === 'AI_BOT';
                    return (
                      <div key={m.id} className={`flex ${isInbound ? 'justify-start' : 'justify-end'}`}>
                        <div
                          className={`max-w-[78%] p-3.5 rounded-2xl shadow-xs text-xs space-y-1.5 ${
                            isInbound
                              ? 'bg-white border border-slate-200 text-slate-900 rounded-tl-xs'
                              : isAi
                              ? 'bg-emerald-50 border border-emerald-200 text-slate-900 rounded-tr-xs'
                              : 'bg-blue-600 text-white rounded-tr-xs'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3 text-[10px] opacity-75 font-bold">
                            <span>
                              {isInbound
                                ? selectedConv.whatsapp_name || selectedConv.contact_name || 'Patient'
                                : isAi
                                ? 'AI Receptionist'
                                : m.structured_payload?.coexistence_echo
                                ? 'WhatsApp Business App (Staff Sync)'
                                : 'Clinic Staff'}
                            </span>
                            <span>
                              {new Date(m.created_at).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed text-[13px]">{m.message_content}</p>

                          {Array.isArray(m.structured_payload?.buttons) &&
                            m.structured_payload.buttons.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {m.structured_payload.buttons.map((b) => (
                                  <button
                                    key={b.id}
                                    type="button"
                                    onClick={() =>
                                      onSimulatePatient(
                                        selectedConv.phone_number || selectedConv.contact_phone,
                                        b.id,
                                        b.title,
                                      )
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-blue-700 text-[11px] font-semibold hover:bg-blue-50"
                                  >
                                    {b.title}
                                  </button>
                                ))}
                              </div>
                            )}

                          {!isInbound && (
                            <div className="flex justify-end items-center gap-2 text-[10px] opacity-75">
                              {typeof m.ai_latency_ms === 'number' && m.ai_latency_ms > 0 && (
                                <span>AI {m.ai_latency_ms}ms</span>
                              )}
                              <span>{m.delivery_status}</span>
                              <CheckCheck className="w-3 h-3" />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Staff Reply & Simulator Bar */}
              <div className="p-4 border-t border-slate-200/80 bg-white space-y-2.5">
                <form onSubmit={handleSubmitStaffReply} className="flex gap-2">
                  <input
                    type="text"
                    value={staffReply}
                    onChange={(e) => onStaffReplyChange(e.target.value)}
                    placeholder="Reply to patient as clinic receptionist (pauses AI)..."
                    className="flex-1 px-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={sendingReply}
                    leftIcon={<Send className="w-3.5 h-3.5" />}
                  >
                    Send Staff Reply
                  </Button>
                </form>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onSimulatePatient(
                      selectedConv.phone_number || selectedConv.contact_phone,
                      undefined,
                      simMessage,
                    );
                  }}
                  className="flex flex-wrap sm:flex-nowrap gap-2 items-center pt-1"
                >
                  <span className="text-[10px] font-bold text-slate-400 uppercase whitespace-nowrap flex items-center gap-1">
                    <FlaskConical className="w-3 h-3" />
                    Simulate Reply:
                  </span>
                  <input
                    type="text"
                    value={simMessage}
                    onChange={(e) => onSimMessageChange(e.target.value)}
                    placeholder="Test next patient message against this thread..."
                    className="flex-1 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  />
                  <Button type="submit" size="sm" variant="outline" loading={isSimulating}>
                    Simulate
                  </Button>
                </form>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8">
              <EmptyState
                icon={<MessageSquare className="w-5 h-5" />}
                title="Select a conversation"
                description="Choose a patient thread on the left to view timeline history, reply manually, or resume AI automation."
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
