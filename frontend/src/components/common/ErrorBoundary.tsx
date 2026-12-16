import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected interface error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('[CLINIQ ErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen flex items-center justify-center bg-[#F7F8FC] p-6">
          <div className="max-w-md w-full bg-white rounded-3xl border border-[#E8ECF4] shadow-xl p-8 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-200">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-extrabold text-[#20243A]">CLINIQ Encountered a Display Error</h1>
            <p className="text-sm text-slate-600">{this.state.message}</p>
            <p className="text-xs text-slate-400">
              Saved records in the clinic database remain safe. Reload the workspace to continue.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0F9D91] text-white text-sm font-bold hover:opacity-95"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reload CLINIQ</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
