// Posting a finished note. Set one or more of these in .env:
//   DISCORD_WEBHOOK_URL   a Discord channel webhook
//   SLACK_WEBHOOK_URL     a Slack incoming webhook
//   TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID
//   NOTE_WEBHOOK_URL      any URL: receives the whole note as JSON
// Only notes that pass the grounding check are posted.

/** The note as plain text with its sources, short enough for a chat message. */
export function noteMessage(r, { baseUrl = process.env.PUBLIC_URL || '' } = {}) {
  const used = new Set([...r.note.text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
  const lines = r.note.lines.filter((l) => l.kind !== 'ruled' && l.kind !== 'untested').map((l) => l.text);
  const sources = r.facts.filter((f) => used.has(f.n)).map((f) => `[${f.n}] ${f.src?.api}: ${f.src?.call}`);
  return [
    ...lines,
    `Ruled out: ${r.hypotheses.filter((h) => h.status === 'ruled out').map((h) => h.title.toLowerCase()).join('; ') || 'nothing'}.`,
    baseUrl ? `${baseUrl}/?note=${r.id}` : null,
    '',
    'Sources:',
    ...sources,
    'Data: CoinGecko API and Solana RPC.',
  ].filter((x) => x != null).join('\n').slice(0, 3800);
}

export async function notify(r, env = process.env, fetchImpl = fetch) {
  const text = noteMessage(r);
  const sent = [];
  const post = async (name, url, body) => {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${name} HTTP ${res.status}`);
    sent.push(name);
  };
  if (env.DISCORD_WEBHOOK_URL) await post('discord', env.DISCORD_WEBHOOK_URL, { content: text.slice(0, 1990) });
  if (env.SLACK_WEBHOOK_URL) await post('slack', env.SLACK_WEBHOOK_URL, { text });
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) await post('telegram', `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true });
  if (env.NOTE_WEBHOOK_URL) await post('webhook', env.NOTE_WEBHOOK_URL, { text, note: r });
  return sent.length ? sent.join(', ') : null;
}
