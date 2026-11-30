import { useRef, useState } from 'react';
import { BffApiError, streamChat } from '../api/client';
import {
  GEMINI_MODELS,
  type ApiErrorPayload,
  type ChatMessage,
  type UsageSummary,
} from '../types';

export interface ChatWorkspaceProps {
  projectId: string;
  location: string;
  onChangeProject: () => void;
  onRequireReauth?: () => void;
}

export function ChatWorkspace({
  projectId,
  location,
  onChangeProject,
  onRequireReauth,
}: ChatWorkspaceProps) {
  const [model, setModel] = useState<string>(GEMINI_MODELS[0]);
  const [systemInstruction, setSystemInstruction] = useState('');
  const [showSystemPrompt, setShowSystemPrompt] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [lastUsage, setLastUsage] = useState<UsageSummary | null>(null);
  const [errorPayload, setErrorPayload] = useState<ApiErrorPayload | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || streaming) {
      return;
    }

    setErrorPayload(null);

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    const modelMsgId = `model-${Date.now() + 1}`;
    const modelPlaceholder: ChatMessage = {
      id: modelMsgId,
      role: 'model',
      text: '',
    };

    const historyForApi = [...messages, userMsg].map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setMessages((prev) => [...prev, userMsg, modelPlaceholder]);
    setPrompt('');
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamChat({
        model,
        messages: historyForApi,
        systemInstruction: systemInstruction.trim() || undefined,
        signal: controller.signal,
        onText: (chunk) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === modelMsgId ? { ...m, text: m.text + chunk } : m)),
          );
        },
        onDone: ({ usage }) => {
          if (usage) {
            setLastUsage(usage);
            setMessages((prev) =>
              prev.map((m) => (m.id === modelMsgId ? { ...m, usage } : m)),
            );
          }
        },
        onError: (err) => {
          setErrorPayload(err);
        },
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        // User intentionally stopped streaming.
      } else if (err instanceof BffApiError) {
        setErrorPayload({
          status: err.status,
          code: err.code,
          message: err.message,
          remediation: err.remediation,
          actionUrl: err.actionUrl,
        });
      } else {
        setErrorPayload({
          code: 'STREAM_FAILED',
          message: err instanceof Error ? err.message : 'Streaming request failed.',
        });
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  };

  return (
    <section className="card chat-workspace" aria-label="Vertex AI Chat Workspace">
      <div className="workspace-toolbar">
        <div className="workspace-context">
          <span className="badge badge--project">Project: {projectId}</span>
          <span className="badge badge--region">Region: {location}</span>
          {lastUsage && (
            <span className="badge badge--usage" data-testid="usage-badge">
              Tokens: {lastUsage.promptTokenCount} in / {lastUsage.candidatesTokenCount} out (
              {lastUsage.totalTokenCount} total)
            </span>
          )}
        </div>

        <div className="workspace-controls">
          <label htmlFor="model-select" className="sr-only">
            Model
          </label>
          <select
            id="model-select"
            className="input input--compact"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            disabled={streaming}
          >
            {GEMINI_MODELS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowSystemPrompt((v) => !v)}
          >
            {showSystemPrompt ? 'Hide System Prompt' : 'System Prompt'}
          </button>

          <button type="button" className="btn btn-secondary" onClick={onChangeProject}>
            Change Project
          </button>
        </div>
      </div>

      {showSystemPrompt && (
        <div className="system-prompt-box">
          <label htmlFor="system-instruction">System Instruction (optional)</label>
          <textarea
            id="system-instruction"
            className="input textarea--compact"
            rows={2}
            placeholder="e.g. You are a concise cloud engineering assistant."
            value={systemInstruction}
            onChange={(e) => setSystemInstruction(e.target.value)}
            disabled={streaming}
          />
        </div>
      )}

      {errorPayload && (
        <div className="banner banner--error" role="alert" data-testid="vertex-error-banner">
          <div className="banner-title">
            <strong>{errorPayload.code}</strong>: {errorPayload.message}
          </div>
          {errorPayload.remediation && <p className="banner-detail">{errorPayload.remediation}</p>}
          <div className="banner-actions">
            {errorPayload.actionUrl && (
              <a
                href={errorPayload.actionUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary"
              >
                Open Google Cloud Console
              </a>
            )}
            {errorPayload.code === 'UNAUTHENTICATED' && onRequireReauth && (
              <button type="button" className="btn btn-primary" onClick={onRequireReauth}>
                Re-authenticate
              </button>
            )}
          </div>
        </div>
      )}

      <div className="chat-transcript" aria-live="polite">
        {messages.length === 0 ? (
          <div className="chat-empty">
            <p className="muted">
              Send a prompt below to run inference against Vertex AI using your own OAuth
              credentials and project quota.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <article key={msg.id} className={`chat-message chat-message--${msg.role}`}>
              <header className="chat-message__header">
                <span className="chat-message__role">
                  {msg.role === 'user' ? 'You' : model}
                </span>
                {msg.usage && (
                  <span className="chat-message__usage">
                    {msg.usage.totalTokenCount} tokens
                  </span>
                )}
              </header>
              <div className="chat-message__body">
                {msg.text || (streaming && msg.role === 'model' ? 'Thinking...' : '')}
              </div>
            </article>
          ))
        )}
      </div>

      <form onSubmit={handleSend} className="chat-composer">
        <label htmlFor="chat-prompt" className="sr-only">
          Prompt
        </label>
        <textarea
          id="chat-prompt"
          className="input chat-input"
          rows={3}
          placeholder="Ask Gemini on Vertex AI... (Ctrl+Enter to send)"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              void handleSend();
            }
          }}
        />
        <div className="chat-composer__actions">
          {streaming ? (
            <button type="button" className="btn btn-danger" onClick={handleStop}>
              Stop
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={!prompt.trim()}>
              Send Prompt
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
