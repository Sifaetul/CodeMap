const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export type ChatHistoryItem = {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  evidence?: Record<string, unknown> | null;
};

export async function fetchChatHistory(
  projectId: string,
  token: string
): Promise<ChatHistoryItem[]> {
  const res = await fetch(`${API}/api/projects/${projectId}/chat/messages`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function clearChatHistory(
  projectId: string,
  token: string
): Promise<boolean> {
  const res = await fetch(`${API}/api/projects/${projectId}/chat/messages`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.ok;
}

export async function streamProjectChat(params: {
  projectId: string;
  message: string;
  token: string;
  contextEntityId?: string | null;
  onToken: (tokenChunk: string) => void;
}): Promise<{ fullReply: string; unauthorized?: boolean }> {
  const { projectId, message, token, contextEntityId = null, onToken } = params;
  const res = await fetch(`${API}/api/projects/${projectId}/chat/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      message,
      context_entity_id: contextEntityId,
    }),
  });

  if (res.status === 401) {
    return { fullReply: '', unauthorized: true };
  }

  if (!res.ok) {
    let detail = 'Request failed';
    try {
      const err = await res.json();
      if (err?.detail) detail = String(err.detail);
    } catch {
      /* ignore non-JSON error body */
    }
    throw new Error(detail);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.body || contentType.includes('application/json')) {
    const data = await res.json();
    const reply = String(data.reply ?? data.response ?? '');
    if (reply) onToken(reply);
    return { fullReply: reply };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';
  let finalReply = '';

  const processEventBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      try {
        const parsed = JSON.parse(jsonStr);
        if (typeof parsed.token === 'string') {
          accumulated += parsed.token;
          onToken(parsed.token);
        }
        if (parsed.done && typeof parsed.full_reply === 'string') {
          finalReply = parsed.full_reply;
        }
      } catch {
        /* ignore malformed partial event */
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() || '';
    for (const part of parts) {
      processEventBlock(part);
    }
  }

  if (buffer.trim()) {
    processEventBlock(buffer);
  }

  return { fullReply: finalReply || accumulated };
}

export async function askSharedChat(params: {
  shareToken: string;
  message: string;
  contextEntityId?: string | null;
}): Promise<{ fullReply: string }> {
  const { shareToken, message, contextEntityId = null } = params;
  const res = await fetch(`${API}/api/public/share/${shareToken}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      context_entity_id: contextEntityId,
    }),
  });
  if (!res.ok) {
    throw new Error('Could not reach shared AI assistant.');
  }
  const data = await res.json();
  return { fullReply: String(data.reply ?? '') };
}
