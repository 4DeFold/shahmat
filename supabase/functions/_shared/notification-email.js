// Notification content only. Delivery, consent, rate limiting and scheduling
// must be implemented server-side before using these messages.
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

function siteUrl(site, path) {
  const base = new URL(site);
  if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error('Expected an HTTPS site origin');
  return new URL(path, base).href;
}
function frame({heading, body, button, href, note, settings, unsubscribe, unsubscribeLabel = 'Отписаться от напоминаний'}) {
  return `<!doctype html>
<html lang="ru"><body style="margin:0;padding:0;background:#f5f5f3;color:#000;font-family:Georgia,'Times New Roman',serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f5f5f3;border-collapse:collapse;"><tr><td align="center" style="padding:36px 16px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background:#fff;border:1px solid #ddddda;border-collapse:collapse;">
<tr><td style="padding:36px 30px 12px;font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.2;letter-spacing:-1px;white-space:nowrap;"><span style="display:inline-block;background:#000;color:#fff;">shah</span><span>mat&#8203;.xyz</span></td></tr>
<tr><td style="padding:36px 30px 0;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.2;">${heading}<span style="color:#777;">.</span></td></tr>
<tr><td style="padding:16px 30px 0;font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#555;">${body}</td></tr>
<tr><td style="padding:28px 30px;"><a href="${escapeHtml(href)}" style="display:inline-block;padding:15px 22px;background:#000;color:#fff;font-family:Arial,sans-serif;font-size:14px;font-weight:700;text-decoration:none;">${button} &rarr;</a></td></tr>
<tr><td style="padding:0 30px 36px;font-family:Arial,sans-serif;font-size:12px;line-height:1.6;color:#777;">${note}<br><br>${unsubscribe ? `<a href="${escapeHtml(unsubscribe)}" style="color:#555;text-decoration:underline;">${escapeHtml(unsubscribeLabel)}</a> · ` : ''}<a href="${escapeHtml(settings)}" style="color:#555;text-decoration:underline;">Настройки писем</a></td></tr>
</table></td></tr></table></body></html>`;
}

/** Render a message. The caller must determine the recipient and eligibility. */
export function renderNotification({type, sender, site, unsubscribe, changes}) {
  const settings=siteUrl(site,'/settings');
  if(type==='invitation') {
    const name=typeof sender==='string'?sender.trim():'';
    if(!name || name.length>80 || /[\r\n\u0000-\u001f]/.test(name)) throw new Error('Invalid sender name');
    const href=siteUrl(site,'/friends');
    return {subject:'Тебя приглашают сыграть — shahmat.xyz',
      text:`${name} приглашает тебя сыграть.\n\nОткрой сайт, чтобы ответить. Приглашение действует недолго и может уже закончиться.\n\n${href}\n\nНастройки писем: ${settings}`,
      html:frame({heading:'Приглашение на партию',body:`${escapeHtml(name)} приглашает тебя сыграть. Открой сайт, чтобы ответить.`,button:'Открыть сайт',href,note:'Приглашение действует недолго и может уже закончиться.',settings})};
  }
  if(type==='puzzle_reminder') {
    const url=new URL(unsubscribe);
    if(url.protocol!=='https:' || url.hostname!=='eswyxbyddkajysogtglp.supabase.co' || url.pathname!=='/functions/v1/mail-dispatch' || !/^[0-9a-f-]{36}$/i.test(url.searchParams.get('unsubscribe')||'')) throw new Error('Invalid unsubscribe link');
    const href=siteUrl(site,'/puzzles');
    return {subject:'Пара ходов для разминки — shahmat.xyz',
      text:`Давно не играли? Реши пару пазлов и возвращайся в свой ритм.\n\n${href}\n\nОтписаться: ${url.href}\nНастройки писем: ${settings}`,
      html:frame({heading:'Время для пары ходов',body:'Давно не играли? Реши пару пазлов и возвращайся в свой ритм.',button:'Решать пазлы',href,note:'Управлять напоминаниями можно в настройках писем.',settings,unsubscribe:url.href})};
  }
  if(type==='rank_change') {
    const url=new URL(unsubscribe), labels={overall:'Общий',bullet:'Пуля',blitz:'Блиц',rapid:'Рапид',classical:'Классика',puzzle:'Пазлы'};
    if(url.protocol!=='https:' || url.hostname!=='eswyxbyddkajysogtglp.supabase.co' || url.pathname!=='/functions/v1/mail-dispatch' || url.searchParams.get('type')!=='rating' || !/^[0-9a-f-]{36}$/i.test(url.searchParams.get('unsubscribe')||'')) throw new Error('Invalid unsubscribe link');
    if(!Array.isArray(changes) || !changes.length || changes.length>6 || changes.some(c=>!Object.hasOwn(labels,c.mode)||!Number.isSafeInteger(c.from)||c.from<1||!Number.isSafeInteger(c.to)||c.to<1||c.from===c.to)) throw new Error('Invalid rank changes');
    const lines=changes.map(c=>`${labels[c.mode]}: ${c.from} → ${c.to}`),href=siteUrl(site,'/rating');
    return {subject:'Твоё место в рейтинге изменилось — shahmat.xyz',
      text:`Места в рейтинге изменились:\n${lines.join('\n')}\n\n${href}\n\nОтписаться: ${url.href}\nНастройки писем: ${settings}`,
      html:frame({heading:'Место в рейтинге изменилось',body:`${lines.map(escapeHtml).join('<br>')}<br><br>Посмотри, как изменилась таблица.`,button:'Открыть рейтинг',href,note:'Места могли снова измениться после отправки письма.',settings,unsubscribe:url.href,unsubscribeLabel:'Отписаться от писем о рейтинге'})};
  }
  throw new Error('Unknown notification type');
}
