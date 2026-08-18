'use client';

import React from 'react';
import { Check, Copy, Link2Off } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { ConfirmDialog } from '@/components/core/Modal';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useFixtureData } from '@/lib/state/use-fixture-data';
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
  const link = useFixtureData(() => telegramApi.getTelegramLink());
  const [code, setCode] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [verifying, setVerifying] = React.useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = React.useState(false);

  const connected = link.data;

  const verify = async () => {
    setError(null);
    setVerifying(true);
    try {
      await telegramApi.verifyPairingCode(code);
      showToast('Telegram connected.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <ScreenStates
      screen="telegram"
      loading={link.loading}
      error={link.error}
      onRetry={link.reload}
      onEmptyAction={() => setCode(telegramApi.FIXTURE_PAIRING_CODE)}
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
                  Open Telegram and start a chat with <strong>@OrbitBuddyBot</strong>.
                </li>
                <li style={{ marginBottom: 'var(--space-2)' }}>
                  Send it the code below. It expires after 10 minutes.
                </li>
                <li>Come back here and enter the same code to finish linking.</li>
              </ol>

              <Card tone="sunken" pad="tight" style={{ margin: 'var(--space-4) 0' }}>
                <div className="row row--between">
                  <span
                    className="metric"
                    style={{ letterSpacing: '0.2em' }}
                    aria-label={`Pairing code ${telegramApi.FIXTURE_PAIRING_CODE.split('').join(' ')}`}
                  >
                    {telegramApi.FIXTURE_PAIRING_CODE}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    iconLeft={<Copy size={14} />}
                    onClick={() => showToast('Code copied.')}
                  >
                    Copy
                  </Button>
                </div>
              </Card>

              <Field label="Enter the code you sent" error={error ?? undefined}>
                {(p) => (
                  <input
                    {...p}
                    className="input"
                    inputMode="numeric"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                )}
              </Field>
              <Button
                variant="primary"
                style={{ marginTop: 'var(--space-4)' }}
                onClick={verify}
                loading={verifying}
              >
                Finish connecting
              </Button>
            </>
          )}
        </Card>

        <Card>
          <SectionHeader title="What the bot can do" as="h3" />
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
        onConfirm={async () => {
          setConfirmDisconnect(false);
          await telegramApi.disconnectTelegram();
          showToast('Telegram disconnected.');
        }}
        title="Disconnect Telegram?"
        description="You'll stop getting the Morning Brief and reminders there. Your plan, routines and wellness history are unaffected."
        confirmLabel="Disconnect"
        tone="danger"
      />
    </ScreenStates>
  );
}
