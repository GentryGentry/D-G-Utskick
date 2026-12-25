import { cleanSubject, mailDocument, mailText } from "../campaign-render";
import { createToken, type TokenKeys } from "../unsubscribe-token";
import { type OutgoingMail } from "./provider";

/** What claim_recipients hands the worker for one recipient. */
export type ClaimedRow = {
  recipient_id: string; campaign_id: string; tenant_id: string; email: string; first_name: string | null;
  subject: string; html: string; text_body: string;
  sender_name: string; reply_to: string; footer_text: string; association_name: string;
};

export function unsubscribeUrl(baseUrl: string, keys: TokenKeys, recipientId: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+/.test(base)) throw new Error("APP_BASE_URL must be a full web address");
  if (process.env.NODE_ENV === "production" && !/^https:\/\//.test(base)) throw new Error("APP_BASE_URL must use https in production");
  return `${base}/unsubscribe/${createToken(keys, recipientId)}`;
}

/** Puts the personal footer and unsubscribe link on the frozen body and adds the headers every mail needs
 *  (RFC 8058: one-click unsubscribe needs an https link in production). */
export function composeMail(row: ClaimedRow, o: { baseUrl: string; keys: TokenKeys; fromAddress: string }): OutgoingMail {
  const url = unsubscribeUrl(o.baseUrl, o.keys, row.recipient_id);
  return {
    recipientId: row.recipient_id,
    to: row.email,
    fromName: row.sender_name.replace(/[\r\n"<>]+/g, " ").trim(),
    fromAddress: o.fromAddress,
    replyTo: row.reply_to,
    subject: cleanSubject(row.subject),
    html: mailDocument({ bodyHtml: row.html, footerText: row.footer_text, associationName: row.association_name, unsubscribeUrl: url }),
    text: mailText({ bodyText: row.text_body, footerText: row.footer_text, associationName: row.association_name, unsubscribeUrl: url }),
    headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}
