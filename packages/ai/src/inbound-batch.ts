/**
 * Utilitários para tratar "bursts" de mensagens: quando um cliente envia
 * várias mensagens seguidas, o pipeline junta-as num único turno antes de
 * pedir uma resposta à IA, em vez de responder mensagem a mensagem.
 */

export interface InboundMessageLike {
  type: string;
  body: string;
}

/** Texto de substituição para mensagens sem corpo (áudio, imagem, ...). */
export function inboundPlaceholder(type: string): string {
  if (type === "audio") {
    return "[O cliente enviou um áudio. Não é possível transcrever neste momento. Pede gentilmente para escrever a mensagem por texto.]";
  }
  if (type === "image") {
    return "[O cliente enviou uma imagem sem legenda.]";
  }
  if (type === "video") {
    return "[O cliente enviou um vídeo sem legenda.]";
  }
  if (type === "document") {
    return "[O cliente enviou um documento sem legenda.]";
  }
  return "[O cliente enviou uma mensagem sem texto.]";
}

/**
 * Compõe várias mensagens de um mesmo burst num único texto de utilizador.
 * Mantém a ordem recebida e usa um marcador quando a mensagem não tem texto.
 */
export function buildBatchedInboundMessage(
  items: InboundMessageLike[],
): string {
  return items
    .map((item) => {
      if (item.body?.trim()) return item.body.trim();
      // Mensagem de texto vazia não acrescenta nada; os media sem legenda
      // mantêm um marcador para o modelo saber que algo foi enviado.
      return item.type === "text" ? "" : inboundPlaceholder(item.type);
    })
    .filter((part) => part.length > 0)
    .join("\n");
}
