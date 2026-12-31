import type { Events } from '../contract';

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning: string;
  streaming: boolean;
  error: string | null;
  reasoningOpen: boolean;
  at: string;
  /** nome del modello che ha scritto la risposta, fissato al momento dell'invio (null per l'utente) */
  modelName: string | null;
}

export type ChatDeltaPayload = Events['chat://delta'];

export function createUserChatMessage(id: string, content: string, at = new Date().toISOString()): ChatMessageItem {
  return {
    id,
    role: 'user',
    content,
    reasoning: '',
    streaming: false,
    error: null,
    reasoningOpen: false,
    at,
    modelName: null,
  };
}

export function createAssistantPlaceholder(
  id: string,
  at = new Date().toISOString(),
  modelName: string | null = null,
): ChatMessageItem {
  return {
    id,
    role: 'assistant',
    content: '',
    reasoning: '',
    streaming: true,
    error: null,
    reasoningOpen: true,
    at,
    modelName,
  };
}

/**
 * Applica un delta in arrivo (chat://delta) mantenendo separati ragionamento e risposta.
 * Un delta senza messaggio corrispondente (per esempio dopo "Pulisci chat") non fa ricomparire
 * nulla, a meno che `createIfMissing` sia attivo.
 */
export function applyChatDelta(
  messages: readonly ChatMessageItem[],
  delta: ChatDeltaPayload,
  options: { createIfMissing?: boolean } = {},
): ChatMessageItem[] {
  const createIfMissing = options.createIfMissing ?? true;
  let found = false;
  const next = messages.map((m) => {
    if (m.id !== delta.chatId || m.role !== 'assistant') return m;
    found = true;
    const nextReasoning = delta.reasoning ? m.reasoning + delta.text : m.reasoning;
    const nextContent = !delta.reasoning ? m.content + delta.text : m.content;
    return {
      ...m,
      reasoning: nextReasoning,
      content: nextContent,
      // Quando inizia il testo il ragionamento si richiude; poi resta il comando manuale
      reasoningOpen:
        !delta.reasoning && delta.text.length > 0 && m.content.length === 0
          ? false
          : m.reasoningOpen,
      streaming: !delta.done,
      error: delta.error ?? m.error,
    };
  });
  if (!found && createIfMissing) {
    return [
      ...next,
      {
        id: delta.chatId,
        role: 'assistant',
        content: delta.reasoning ? '' : delta.text,
        reasoning: delta.reasoning ? delta.text : '',
        streaming: !delta.done,
        error: delta.error,
        reasoningOpen: delta.reasoning || delta.text.length === 0,
        at: new Date().toISOString(),
        modelName: null,
      },
    ];
  }
  return next;
}

export function buildApiChatHistory(
  messages: readonly ChatMessageItem[],
): { role: 'user' | 'assistant'; content: string }[] {
  return messages
    .filter((m) => !m.streaming && m.content.trim().length > 0 && !m.error)
    .map((m) => ({ role: m.role, content: m.content }));
}
