import { useLayoutEffect, useRef, useState } from "react";
import type { ThreadMessage } from "../../types";
import styles from "./styles.module.scss";

export type AnnotationRepliesProps = {
  messages: ThreadMessage[];
  /** Resolves when the server has the reply; rejects to keep the draft. */
  onReply: (content: string) => Promise<void>;
  accentColor: string;
  disabled?: boolean;
};

const formatTime = (timestamp: number) =>
  new Date(timestamp).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/** A saved note's replies, and a field for adding one. */
export function AnnotationReplies({
  messages,
  onReply,
  accentColor,
  disabled = false,
}: AnnotationRepliesProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const canSend = !disabled && !sending && !!text.trim();
  const listRef = useRef<HTMLOListElement>(null);

  // Open on the latest reply.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setFailed(false);
    try {
      await onReply(text.trim());
      setText("");
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={styles.replies} data-annotation-replies>
      {messages.length > 0 && (
        <ol ref={listRef} className={styles.replyList}>
          {messages.map((message) => (
            <li key={message.id} className={styles.reply} data-reply-role={message.role}>
              <div className={styles.replyMeta}>
                {message.authorName && (
                  <span className={styles.replyAuthor}>{message.authorName}</span>
                )}
                {message.role === "agent" && (
                  <span className={styles.replyAgent}>Agent</span>
                )}
                <time
                  className={styles.replyTime}
                  dateTime={new Date(message.timestamp).toISOString()}
                >
                  {formatTime(message.timestamp)}
                </time>
              </div>
              <p className={styles.replyText}>{message.content}</p>
            </li>
          ))}
        </ol>
      )}
      <div className={styles.replyComposer}>
        <textarea
          className={styles.replyField}
          style={{ borderColor: isFocused ? accentColor : undefined }}
          placeholder="Reply..."
          aria-label="Reply"
          rows={1}
          value={text}
          disabled={disabled}
          onChange={(event) => {
            setText(event.target.value);
            setFailed(false);
          }}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button
          type="button"
          className={styles.submit}
          style={{ backgroundColor: accentColor, opacity: canSend ? 1 : 0.4 }}
          disabled={!canSend}
          onClick={() => void send()}
        >
          Reply
        </button>
      </div>
      {failed && (
        <p className={styles.replyError} role="alert">
          Couldn't send your reply. Try again.
        </p>
      )}
    </div>
  );
}
