'use client';

import React from 'react';
import { Check, Link2Off, Loader2 } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { ConfirmDialog } from '@/components/core/Modal';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as telegramApi from '@/lib/data/telegram';

/**
 * Telegram — connect flow plus a transcript of what the bot actually replies.
 *
 * The bot is a mirror, not a second product: every command shown here maps onto
 * something the app already does, which is why the transcript quotes the real
 * webhook's replies rather than inventing a richer bot.
 */
export function TelegramScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const link = useOrbitQuery(qk.telegram(), () => telegramApi.getTelegramLink());
  const invalidate = useInvalidate();
  const act = useAction();
  const [confirmDisconnect, setConfirmDisconnect] = React.useState(false);

  const connected = link.data;

  // The code is issued here but redeemed by the telegram-webhook Edge Function,
  // so the screen polls for the link row rather than submitting anything. The
  // RPC returns the same code until it expires, so re-issuing on mount does not
  // move the target while someone is typing it into Telegram.
  const pairing = useOrbitQuery(
    qk.telegramPairingCode(),
    () => telegramApi.issueTelegramPairingCode(),
    { enabled: !link.loading && !connected },
  );

  React.useEffect(() => {
    if (connected) return undefined;
    const timer = setInterval(() => link.reload(), 5000);
    return () => clearInterval(timer);
  }, [connected, link]);

  const code = pairing.data?.code ?? null;
  const deepLink = code
    ? `https://t.me/${telegramApi.TELEGRAM_BOT_USERNAME}?start=${code}`
    : null;

  return (
    <ScreenStates
      screen="telegram"
      loading={link.loading}
      error={link.error}
      onRetry={link.reload}
      onEmptyAction={link.reload}
      onSuccessAction={() => onNavigate('/dashboard')}
      loadingLabel="Checking your Telegram connection"
    >
      <div className="grid grid--sidebar-right">
        <Card>
          {connected ? (
            <>
              <SectionHeader
                title="Connected"
                subtitle={`Linked as @${connected.telegram_username}`}
                action={
                  <Button
                    variant="secondary"
                    iconLeft={<Link2Off size={16} />}
                    onClick={() => setConfirmDisconnect(true)}
                  >
                    Disconnect
                  </Button>
                }
              />
              <div className="row" style={{ gap: 'var(--space-3)' }}>
                <Check size={20} color="var(--data-exercise)" aria-hidden="true" />
                <p className="body" style={{ margin: 0 }}>
                  You'll get the Morning Brief at 7:00 AM, and you can log with{' '}
                  <code>/done</code> and <code>/wellness</code> without opening the app.
                </p>
              </div>
            </>
          ) : (
            <>
              <SectionHeader
                title="Connect Telegram"
                subtitle="Optional. Everything the bot does, the app already does."
              />
              <ol className="body" style={{ paddingLeft: '1.2em', marginTop: 0 }}>
                <li style={{ marginBottom: 'var(--space-2)' }}>
                  Open Telegram and start a chat with{' '}
                  <strong>@{telegramApi.TELEGRAM_BOT_USERNAME}</strong>.
                </li>
                <li style={{ marginBottom: 'var(--space-2)' }}>
                  Send it <code>/start</code> followed by your connect code below.
                </li>
                <li>Leave this page open — it updates on its own once the link is made.</li>
              </ol>

              {pairing.error ? (
                <Card tone="sunken" pad="tight" style={{ margin: 'var(--space-4) 0' }}>
                  <p className="body-sm" style={{ margin: 0 }} role="alert">
                    Your connect code could not be created. {pairing.error.message}
                  </p>
                </Card>
              ) : (
                <Card tone="sunken" pad="tight" style={{ margin: 'var(--space-4) 0' }}>
                  <p className="caption" style={{ marginTop: 0, marginBottom: 'var(--space-2)' }}>
                    Your connect code — valid for 15 minutes, single use.
                  </p>
                  <p
                    style={{
                      margin: 0,
                      fontFamily: 'var(--font-mono, monospace)',
                      fontSize: 'var(--text-h2)',
                      letterSpacing: '0.18em',
                      color: 'var(--text-heading)',
                    }}
                    aria-label={code ? `Connect code ${code.split('').join(' ')}` : 'Creating your connect code'}
                  >
                    {code ?? '········'}
                  </p>
                  {code && (
                    <p className="caption" style={{ marginBottom: 0 }}>
                      Send <code>/start {code}</code> to the bot.
                    </p>
                  )}
                </Card>
              )}

              <div className="row row--wrap" style={{ gap: 'var(--space-2)' }}>
                {deepLink && (
                  // A real anchor, not a Button with an onClick: this navigates
                  // somewhere, so it should behave like a link for keyboard,
                  // middle-click and screen-reader users. Styled from the same
                  // tokens as the primary button so it still reads as the main
                  // action. Telegram fills the code in when the chat opens,
                  // which is the whole point — nothing to retype.
                  <a
                    href={deepLink}
                    target="_blank"
                    rel="noreferrer noopener"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      height: 38,
                      padding: '0 16px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--orbit-coral-500)',
                      color: 'var(--text-on-accent)',
                      boxShadow: 'var(--shadow-accent)',
                      fontSize: 14,
                      fontWeight: 500,
                      textDecoration: 'none',
                    }}
                  >
                    Open Telegram and connect
                  </a>
                )}
                <Button variant="secondary" onClick={link.reload} loading={link.isFetching}>
                  Check again
                </Button>
              </div>

              <div className="row" style={{ gap: 'var(--space-3)', marginTop: 'var(--space-4)' }}>
                <Loader2 size={18} className="spin" color="var(--text-muted)" aria-hidden="true" />
                <p className="body-sm" style={{ margin: 0 }} role="status">
                  Waiting for Telegram. This page updates itself once the bot confirms.
                </p>
              </div>
            </>
          )}
        </Card>

        <Card>
          <SectionHeader
            title="What the bot can do"
            subtitle="An example conversation, not a live feed."
            as="h3"
          />
          <div
            className="stack"
            style={{ gap: 'var(--space-2)', maxHeight: 460, overflowY: 'auto' }}
            aria-label="Example Telegram conversation"
          >
            {telegramApi.TELEGRAM_TRANSCRIPT.map((message, i) => (
              <div
                key={i}
                className="row"
                style={{ flexDirection: message.from === 'user' ? 'row-reverse' : 'row' }}
              >
                <div
                  style={{
                    maxWidth: '86%',
                    background: message.from === 'user' ? 'var(--orbit-navy-900)' : 'var(--surface-sunken)',
                    color: message.from === 'user' ? 'var(--text-on-shell)' : 'var(--text-body)',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-2) var(--space-3)',
                    whiteSpace: 'pre-line',
                    fontSize: 'var(--text-sm)',
                    lineHeight: 'var(--lh-sm)',
                  }}
                >
                  {message.text}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmDisconnect}
        onClose={() => setConfirmDisconnect(false)}
        onConfirm={() => act(async () => {
          setConfirmDisconnect(false);
          await telegramApi.disconnectTelegram();
          await invalidate(qk.telegram());
          showToast('Telegram disconnected.');
        })}
        title="Disconnect Telegram?"
        description="You'll stop getting the Morning Brief and reminders there. Your plan, routines and wellness history are unaffected."
        confirmLabel="Disconnect"
        tone="danger"
      />
    </ScreenStates>
  );
}
