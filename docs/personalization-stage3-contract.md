# Personalization — stage 3 (message reactions) contract

Worktree: `/Users/anastasia/Desktop/Кабинет/work/real-cabinet-personalization`
Branch: `feature/personalization` (stage 1 `d1d89f9`, stage 2 `44d1baa`).
Do NOT deploy, push, commit, switch branches, or touch `.env` / `docs/news/`.
**Do not change anything under `backend/app/integrations/bitrix24/`.** Reactions are cabinet-only,
they must not sync to Bitrix or create Bitrix calls.

## Goal
Reactions to chat messages: quick set 👍 ✅ 🙏 ❤️ 😊 ❓ plus custom URITECH emoji (as `:code:`),
visible to both participants, real-time.

## Data model
`chat_message_reactions`:
- id uuid pk
- message_id uuid FK `chat_messages.id` ON DELETE CASCADE, indexed
- user_id uuid FK `users.id` ON DELETE CASCADE
- emoji varchar(40) not null (unicode grapheme or `:code:` token)
- created_at (TimestampMixin)
- unique (message_id, user_id, emoji)

Alembic migration down_revision = `a9f4c2e1b703`.

## API (prefix /api/v1)
- `POST /chat/messages/{message_id}/reactions` body `{"emoji": "👍"}` -> toggle (add if absent, remove if present):
  `{message_id, reactions: [{emoji, count, me}]}`.
  - Any authenticated chat participant: partner only for own room; admin/super_admin for staff rooms
    (`admin`, `tech_support`). Message must exist, not deleted, and belong to an accessible room.
  - Validate emoji: 1..8 unicode code points, or `:code:` where code exists and is active.
  - Limit 20 distinct reactions per user per message (400).
- `ChatMessageRead.reactions: list[{emoji, count, me}]` (default []), aggregated and ordered by first
  appearance or count; `me` = viewer reacted.
- Enrich in `_messages_to_read(session, messages, viewer_id)` with one batched query; update all call sites
  (partner `get_messages`, admin messages, `send_message`). WS payload for new messages includes `reactions`.
- WS event on toggle: `{type: "reactions_updated", room_id, message_id, reactions}` broadcast to room
  participants via `get_room_participant_ids` (add `broadcast_reactions_updated` helper).
- No Bitrix.

## Frontend
- `api/chat.ts`: `ChatReaction {emoji,count,me}`, `reactions` on messages, `toggleReaction(messageId, emoji)`.
- `useWsChat`: accept `reactions_updated`, expose reaction updates or merge into query cache
  (`chatMessages` infinite query) and local `wsMessages`.
- `ReactionBar` under each message bubble:
  - existing reactions as chips with count; own reaction highlighted; click toggles;
  - "+" opens a small popover with quick set 👍 ✅ 🙏 ❤️ 😊 ❓ and a button to pick a URITECH emoji
    (reuse EmojiPicker or its catalog); clicking toggles;
  - compact, works on partner and admin chat.
- Optimistic UI or invalidate messages after toggle; real-time update from WS.
- Keep existing message layout/avatars; no new dependencies.
- No Bitrix.

## Tests
Backend: toggle add/remove, counts/me, partner cannot touch foreign room, staff can, deleted message 404,
invalid emoji 400, custom emoji validation, unique constraint; S3/emoji fixture reuse.
Frontend: reaction chips render/toggle behavior if practical; typecheck/build/test.

## DoD
- ruff + format clean; new tests pass on fresh DB.
- `npm run typecheck`, `npm run build`, `npm test` pass.
- No Bitrix changes, no commit.
