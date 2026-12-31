import { SITE } from "@/lib/constants/site";
import type { NotificationKind } from "@/types/database";

export type TemplateInput = {
  kind: NotificationKind;
  siteUrl: string;
  caseRef: string;
  claimSummary: string;
  unsubscribeUrl: string;
  /** case_published */
  publishedUrl?: string | null;
  /** case_rejected / case_needs_evidence: the reviewer's note, written for the submitter. */
  reviewerNote?: string | null;
};
export type RenderedEmail = { subject: string; text: string; html: string };

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Only http(s) links are ever rendered as links. */
const safeUrl = (u: string | null | undefined) => (u && /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : null);

/**
 * Plain, calm transactional emails about the recipient's OWN case. No tracking
 * pixels, no third-party content, every dynamic value escaped.
 */
export function renderEmail(t: TemplateInput): RenderedEmail {
  const ref = clip(t.caseRef, 40);
  const claim = clip(t.claimSummary.replace(/\s+/g, " ").trim(), 280);
  const note = t.reviewerNote ? clip(t.reviewerNote.trim(), 800) : null;
  const account = `${t.siteUrl}/account`;
  const published = safeUrl(t.publishedUrl);
  const evidence = `${t.siteUrl}/feedback?case=${encodeURIComponent(ref)}&type=additional_evidence`;

  let subject: string;
  let lines: { text: string; html: string }[];
  switch (t.kind) {
    case "case_received":
      subject = `We received your rebuttal trigger ${ref}`;
      lines = [
        p("Thanks for reporting this narrative. We've started checking it."),
        p("What happens next: we analyse your evidence, locate the original post and check your counterproof. A human reviewer decides before anything is published."),
      ];
      break;
    case "case_published":
      subject = `Your rebuttal is live: ${ref}`;
      lines = [
        p("A reviewer approved the rebuttal, and it's now published on X."),
        ...(published ? [link("View the rebuttal on X", published)] : []),
        p("It's also listed in the public tracker."),
      ];
      break;
    case "case_rejected":
      subject = `Update on ${ref}: no rebuttal will be published`;
      lines = [
        p("A reviewer looked at this case and decided not to publish a rebuttal."),
        ...(note ? [quote("Reviewer's note", note)] : []),
        p("If you think this was wrong, you can send a correction or more evidence from your account."),
      ];
      break;
    case "case_review_requested":
      subject = `Please check your case ${ref}`;
      lines = [
        p("We've analysed your evidence and drafted a rebuttal. Please check that we understood the claim, found the right post and got the facts right."),
        link("Review your case", account),
        p("Your check helps the reviewer, who makes the final decision before anything is published. If you don't reply, the review goes ahead without it."),
      ];
      break;
    case "case_needs_evidence":
      subject = `${ref}: more evidence needed`;
      lines = [
        p("A reviewer needs more evidence before a rebuttal can be published."),
        ...(note ? [quote("What's missing", note)] : []),
        link("Add evidence to this case", evidence),
      ];
      break;
  }

  const head = [p(`Case ${ref}`), quote("Claim you reported", claim)];
  const foot = [
    p(`See all your cases: ${account}`, `See all your cases in <a href="${esc(account)}">your account</a>.`),
    p(
      `You get these emails because you asked to be notified. Stop them: ${t.unsubscribeUrl}`,
      `You get these emails because you asked to be notified. <a href="${esc(t.unsubscribeUrl)}">Unsubscribe</a>.`,
    ),
  ];
  const all = [...head, ...lines, ...foot];
  return {
    subject: `${subject} · ${SITE.name}`,
    text: all.map((l) => l.text).join("\n\n"),
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f8fafc;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a"><div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;border:1px solid #e2e8f0"><p style="margin:0 0 16px;font-weight:800;letter-spacing:.02em">${esc(SITE.name)}</p>${all.map((l) => l.html).join("")}</div></body></html>`,
  };
}

function p(text: string, html?: string) {
  return { text, html: `<p style="margin:0 0 14px;line-height:1.5">${html ?? esc(text)}</p>` };
}
function quote(label: string, body: string) {
  return {
    text: `${label}:\n"${body}"`,
    html: `<p style="margin:0 0 4px;font-size:12px;color:#64748b">${esc(label)}</p><blockquote style="margin:0 0 14px;padding:8px 12px;border-left:3px solid #cbd5e1;color:#334155">${esc(body)}</blockquote>`,
  };
}
function link(label: string, url: string) {
  return { text: `${label}: ${url}`, html: `<p style="margin:0 0 14px"><a href="${esc(url)}" style="color:#1d4ed8;font-weight:600">${esc(label)}</a></p>` };
}
