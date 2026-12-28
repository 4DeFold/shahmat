// Correspondence chess arbiter. The service role stays in this function. Every
// state change goes through the shared FIDE rules module, then a compare-and-set
// on `version`, so two concurrent submissions cannot both be recorded.
import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { Chess } from 'npm:chess.js@1.4.0';
import { applyAction, settle, claimableDraw, createGame, RuleError } from '../_shared/correspondence-rules.js';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const usernamePattern = /^[A-Za-z0-9_]{3,24}$/;
const actions = new Set(['move', 'resign', 'offer_draw', 'accept_draw', 'decline_draw', 'claim_draw']);

// Database row <-> rules state. The rules work in milliseconds since the epoch.
const toState = (row: any) => ({
  white_id: row.white_id, black_id: row.black_id, status: row.status, result: row.result, reason: row.reason,
  moves: row.moves, base_fen: row.base_fen, fen: row.fen, turn: row.turn,
  deadline_ms: Date.parse(row.deadline_at), draw_offer: row.draw_offer, version: row.version,
});
const toRow = (s: any) => ({
  white_id: s.white_id, black_id: s.black_id, status: s.status, result: s.result, reason: s.reason,
  moves: s.moves, base_fen: s.base_fen, fen: s.fen, turn: s.turn, deadline_at: new Date(s.deadline_ms).toISOString(),
  draw_offer: s.draw_offer, version: s.version, updated_at: new Date().toISOString(),
  finished_at: s.status === 'finished' ? new Date(s.finished_ms ?? Date.now()).toISOString() : null,
});
// Clients receive only what they need, including the claimable draw for the side to move.
const view = (row: any, me: string) => ({
  id: row.id, color: row.white_id === me ? 'w' : 'b', white_id: row.white_id, black_id: row.black_id,
  status: row.status, result: row.result, reason: row.reason, fen: row.fen, turn: row.turn,
  moves: row.moves, deadline_at: row.deadline_at, draw_offer: row.draw_offer, version: row.version,
  claimable_draw: row.status === 'active' ? claimableDraw({ ...toState(row) }, Chess) : null,
});

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return reply({ error: 'Метод не поддерживается.' }, 405);
  const token = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return reply({ error: 'Сервис недоступен.' }, 503);
  if (!token) return reply({ error: 'Необходимо войти.' }, 401);
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth.user) return reply({ error: 'Необходимо войти.' }, 401);
  const me = auth.user.id;
  let body: any;
  try { body = await request.json(); } catch { return reply({ error: 'Неверный запрос.' }, 400); }
  if (!body || typeof body !== 'object' || typeof body.action !== 'string') return reply({ error: 'Неверный запрос.' }, 400);

  try {
    if (body.action === 'list') {
      const { data, error } = await db.from('correspondence_games').select('*')
        .or(`white_id.eq.${me},black_id.eq.${me}`).order('updated_at', { ascending: false }).limit(50);
      if (error) throw error;
      const rows = [];
      for (const row of data) rows.push(await settleStored(db, row));
      return reply({ games: rows.map(row => view(row, me)), players: await usernames(db, rows) });
    }

    if (body.action === 'create') {
      // Games start only between accepted friends. The check runs here, not only in the page.
      const name = typeof body.opponent === 'string' ? body.opponent.trim() : '';
      if (!usernamePattern.test(name)) return reply({ error: 'Выберите друга из списка.' }, 400);
      // Escape LIKE wildcards: "_" is valid in nicknames and must match literally.
      const literal = name.replace(/[\\%_]/g, (match: string) => '\' + match);
      const { data: opponent, error: lookupError } = await db.from('profiles').select('id,username').ilike('username', literal).maybeSingle();
      if (lookupError) throw lookupError;
      if (!opponent) return reply({ error: 'Игрок не найден.' }, 404);
      if (opponent.id === me) return reply({ error: 'Нельзя играть с самим собой.' }, 400);
      const { data: friendship, error: friendError } = await db.from('social_friendships').select('requester')
        .or(`and(requester.eq.${me},recipient.eq.${opponent.id}),and(requester.eq.${opponent.id},recipient.eq.${me})`)
        .eq('accepted', true).maybeSingle();
      if (friendError) throw friendError;
      if (!friendship) return reply({ error: 'Партию можно начать только с другом.' }, 403);
      const now = Date.now();
      const base = createGame({ whiteId: me, blackId: opponent.id, now });
      // Colours are random so neither player always gets the first move.
      const iAmWhite = crypto.getRandomValues(new Uint8Array(1))[0] < 128;
      const state = iAmWhite ? base : { ...base, white_id: opponent.id, black_id: me };
      const { data: inserted, error } = await db.from('correspondence_games').insert({ ...toRow(state), created_at: new Date(now).toISOString() }).select('*').single();
      if (error) throw error;
      return reply({ game: view(inserted, me), players: { [me]: null, [opponent.id]: opponent.username } });
    }

    if (!idPattern.test(body.gameId || '')) return reply({ error: 'Неверная партия.' }, 400);
    const { data: row, error: readError } = await db.from('correspondence_games').select('*').eq('id', body.gameId).maybeSingle();
    if (readError) throw readError;
    if (!row || (row.white_id !== me && row.black_id !== me)) return reply({ error: 'Партия не найдена.' }, 404);

    if (body.action === 'get') {
      const settled = await settleStored(db, row);
      return reply({ game: view(settled, me), players: await usernames(db, [settled]) });
    }

    if (!actions.has(body.action)) return reply({ error: 'Неизвестное действие.' }, 400);
    if (!Number.isSafeInteger(body.version)) return reply({ error: 'Неверный запрос.' }, 400);
    if (body.version !== row.version) return reply({ error: 'Партия уже изменилась. Обновите страницу.', game: view(row, me) }, 409);
    const color = row.white_id === me ? 'w' : 'b';
    if (body.action === 'move' && (typeof body.san !== 'string' || body.san.length > 12)) return reply({ error: 'Запишите ход в шахматной нотации.' }, 400);

    const state = toState(row);
    let next;
    try {
      next = applyAction(state, { type: body.action, color, san: body.san }, Date.now(), Chess);
    } catch (error) {
      if (error instanceof RuleError) return reply({ error: error.message }, 400);
      throw error;
    }
    // A late move is recorded as a timeout loss, not as the move.
    const late = next.status === 'finished' && next.reason === 'timeout' && body.action === 'move';
    if (late) next = settle(state, Date.now());
    const saved = await commit(db, row, next);
    if (late) return reply({ error: 'Срок хода истёк: партия завершена по времени.', game: view(saved, me) }, 409);
    return reply({ game: view(saved, me) });
  } catch {
    return reply({ error: 'Не удалось выполнить запрос. Попробуйте ещё раз.' }, 503);
  }
});

// Public nicknames only; no e-mail or profile details leave the function.
async function usernames(db: any, rows: any[]) {
  const ids = [...new Set(rows.flatMap(row => [row.white_id, row.black_id]))];
  if (ids.length === 0) return {};
  const { data, error } = await db.from('profiles').select('id,username').in('id', ids);
  if (error) throw error;
  return Object.fromEntries((data || []).map((p: any) => [p.id, p.username]));
}

// Compare-and-set: only one writer can move the game from `row.version` forward.
async function commit(db: any, row: any, next: any) {
  const { data, error } = await db.from('correspondence_games').update(toRow(next))
    .eq('id', row.id).eq('version', row.version).select('*').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('version conflict');
  return data;
}

// Applies a deadline loss (and records it) before any player sees the game.
async function settleStored(db: any, row: any) {
  if (row.status !== 'active') return row;
  const state = toState(row);
  const settled = settle(state, Date.now());
  if (settled === state) return row;
  return commit(db, row, settled);
}
