// Telegram Bot API client. The token lives only in Script Properties.

function tg(method, payload) {
  const token = getSecret('TELEGRAM_TOKEN');
  if (!token) throw new Error('Telegram bot token is not set');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload || {}),
    muteHttpExceptions: true,
  });
  const body = JSON.parse(res.getContentText() || '{}');
  if (!body.ok) throw new Error('Telegram ' + method + ' failed: ' + (body.description || res.getResponseCode()));
  return body.result;
}

function escapeHtml(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatMoney(n) {
  return n >= 1000 ? '$' + Math.round(n / 1000) + 'K' : '$' + n;
}

function salaryLabel(job) {
  if (job.salaryMin && job.salaryMax && job.salaryMin !== job.salaryMax) {
    return formatMoney(job.salaryMin) + '–' + formatMoney(job.salaryMax);
  }
  if (job.salaryMax) return formatMoney(job.salaryMax);
  return job.salaryText || 'Not listed';
}

function relativeTime(iso) {
  if (!iso) return 'unknown';
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return mins + ' min ago';
  if (mins < 48 * 60) return Math.round(mins / 60) + 'h ago';
  return Math.round(mins / 1440) + 'd ago';
}

const SPONSOR_LABEL = { yes: '🟢 Sponsorship mentioned', no: '🔴 No sponsorship', unknown: '🟡 Sponsorship not mentioned' };
const WORKPLACE_LABEL = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site', unknown: '' };

function jobMessage(row, profileNames) {
  const lines = [
    '🟢 <b>New job match</b> · ' + escapeHtml(profileNames.join(', ')),
    '',
    '<b>' + escapeHtml(row.title) + '</b>',
    escapeHtml(row.company),
    '',
    '📍 ' + escapeHtml([row.location, WORKPLACE_LABEL[row.workplace]].filter(Boolean).join(' · ') || 'Location not listed'),
    '💰 ' + escapeHtml(salaryLabel(row)),
    '🕐 Posted ' + relativeTime(row.postedAt),
  ];
  if (row.employment && row.employment !== 'unknown') lines.push('💼 ' + escapeHtml(row.employment));
  lines.push(SPONSOR_LABEL[row.sponsorship] || SPONSOR_LABEL.unknown);
  if (row.years) lines.push('🎓 ' + row.years + '+ years asked');
  lines.push('⭐ Match ' + row.score + '%' + (row.skills ? ' · ' + escapeHtml(row.skills) : ''));
  if (row.resumeScore !== '' && row.resumeScore !== undefined && row.resumeScore !== null) {
    lines.push('📄 Resume match ' + row.resumeScore + '%' + (row.resumeMissing ? ' · missing ' + escapeHtml(row.resumeMissing) : ''));
  }
  lines.push('', '<i>via ' + escapeHtml((SOURCES[row.source] || {}).label || row.source) + '</i>');
  return lines.join('\n');
}

function actionUrl(base, action, key) {
  return base + '?action=' + action + '&key=' + encodeURIComponent(key);
}

function sendJobAlert(row, profileNames, webAppUrl) {
  const keyboard = [[{ text: '🔗 View job', url: row.url }]];
  if (webAppUrl) {
    keyboard.push([
      { text: '⭐ Save', url: actionUrl(webAppUrl, 'saved', row.key) },
      { text: '✖ Dismiss', url: actionUrl(webAppUrl, 'dismissed', row.key) },
    ]);
  }
  return tg('sendMessage', {
    chat_id: getSecret('TELEGRAM_CHAT_ID'),
    text: jobMessage(row, profileNames),
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: keyboard },
  });
}

function sendTelegramText(html) {
  return tg('sendMessage', {
    chat_id: getSecret('TELEGRAM_CHAT_ID'),
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
}

function telegramReady() {
  return Boolean(getSecret('TELEGRAM_TOKEN') && getSecret('TELEGRAM_CHAT_ID'));
}

// Finds the private chat of whoever last messaged the bot (the user sends /start first).
function findTelegramChat() {
  tg('deleteWebhook', {});
  const updates = tg('getUpdates', { limit: 100, allowed_updates: ['message'] });
  const chats = updates
    .map((u) => u.message && u.message.chat)
    .filter((c) => c && c.type === 'private');
  if (!chats.length) return null;
  const chat = chats[chats.length - 1];
  setSecret('TELEGRAM_CHAT_ID', String(chat.id));
  return { id: chat.id, name: [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || '' };
}

function seedSummaryMessage(profile, rows) {
  const mine = rows
    .filter((r) => String(r.profiles).split(',').includes(profile.id))
    .sort((a, b) => b.score - a.score);
  const lines = ['🔍 <b>First scan done: ' + escapeHtml(profile.name) + '</b>'];
  if (!mine.length) {
    lines.push('No matches in the last 30 days yet. You will get an alert here as soon as one appears.',
      'Tip: widen the job titles or locations if this stays quiet.');
    return lines.join('\n');
  }
  lines.push(mine.length + ' recent match' + (mine.length === 1 ? ' is' : 'es are') + ' on your dashboard. Top picks:', '');
  mine.slice(0, 3).forEach((r) => {
    lines.push('• <a href="' + escapeHtml(r.url) + '">' + escapeHtml(r.title) + '</a> · ' + escapeHtml(r.company) + ' · ' + r.score + '%');
  });
  lines.push('', 'From now on, each new match arrives here as its own alert.');
  return lines.join('\n');
}
