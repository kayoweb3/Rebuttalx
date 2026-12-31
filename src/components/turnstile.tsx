"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";

import { publicEnv } from "@/lib/env";

type TurnstileApi = {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(widgetId?: string): void;
  remove(widgetId: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SITE_KEY = publicEnv.turnstileSiteKey;
/** True when a site key is configured; forms then require a token before uploading. */
export const CAPTCHA_ENABLED = Boolean(SITE_KEY);
/** Hidden input the widget adds to the surrounding form (same name the server reads). */
export const CAPTCHA_FIELD = "cf-turnstile-response";

/** Reads the current token from a form's data; undefined when CAPTCHA is off or unsolved. */
export function captchaToken(fd: FormData): string | undefined {
  const v = fd.get(CAPTCHA_FIELD);
  return typeof v === "string" && v ? v : undefined;
}

/**
 * Cloudflare Turnstile widget (explicit render). Renders nothing without
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY. Tokens are single-use: change `resetKey`
 * after every submit attempt to get a fresh one.
 */
export function Turnstile({ action, resetKey }: { action: string; resetKey?: unknown }) {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const firstReset = useRef(true);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!SITE_KEY || !ready || !container.current || widgetId.current || !window.turnstile) return;
    widgetId.current = window.turnstile.render(container.current, {
      sitekey: SITE_KEY,
      action,
      theme: "auto",
      "refresh-expired": "auto",
    });
    return () => {
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [ready, action]);

  useEffect(() => {
    if (firstReset.current) {
      firstReset.current = false;
      return;
    }
    if (widgetId.current) window.turnstile?.reset(widgetId.current);
  }, [resetKey]);

  if (!SITE_KEY) return null;
  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" onReady={() => setReady(true)} />
      <div ref={container} className="min-h-[65px]" aria-label="Verification check" />
    </>
  );
}
