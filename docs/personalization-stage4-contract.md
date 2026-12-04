# Personalization — stage 4 (addressed chat notifications) contract

Worktree: `/Users/anastasia/Desktop/Кабинет/work/real-cabinet-personalization`
Branch: `feature/personalization` (`d1d89f9`, `44d1baa`, `1fe211e`).
Do NOT deploy, push, commit, switch branches, or touch `.env` / `docs/news/`.
**Do not change `backend/app/integrations/bitrix24/`.** Notifications are cabinet-only.

## Decision
Messages stay visible to all admins (soft routing). Only the **assigned** admin gets a bell
notification. If no admin is assigned, notifications go to all admins (current behaviour).
Super-admin can reassign at any time.

Счётчик на вкладке «Рабочие вопросы» — отдельная история: он считается по сообщениям
партнёра после последнего открытия комнаты **этим** сотрудником. Поэтому цифры видит и
суперадмин, которому уведомления не адресуются.

## Data model
`notifications` add:
- `chat_room_id` uuid nullable FK `chat_rooms.id` ON DELETE CASCADE, indexed.

`chat_room_read_states` (user_id, room_id, last_read_at) — личная отметка прочтения
служебного чата для счётчика в списке «Рабочие вопросы». Одна строка на пару
«пользователь + комната».

Alembic: stage 4 — `e7b1c4d9a236` (down_revision `c8d3e5f7a901`); личные отметки
прочтения — `b7c1e2f3a4d5` (down_revision `d4a1c7e92f31`).

## Backend behaviour
1. When a partner sends a message into an `admin` room (`sender_type="user"`), in the same
   transaction create or refresh one **unread** notification for the assigned admin
   (`partners.manager_user_id`); if none, for every `admin`/`super_admin`.
   - type `chat_message`, title `Новое сообщение от <company_name>`,
     message = short text/preview, link `/admin/chat?room=<room_id>`, `chat_room_id=room_id`.
   - Deduplicate: an existing unread `chat_message` notification for the same user+room is
     updated (message/title) instead of creating a new row.
   - Do not notify the sender. No Bitrix calls.
2. `GET /admin/chat/unread-count` for the current admin = count of unread `chat_message`
   notifications of this user (not all unread messages in the DB).
3. `GET /admin/chat/rooms`: `unread_count` per room для `admin`-комнат = число сообщений
   партнёра (`sender_type="user"`) после `chat_room_read_states.last_read_at` текущего
   сотрудника; если отметки нет — все сообщения партнёра в комнате. У каждого админа свой
   счётчик. Техподдержка остаётся на счётчике по `delivery_status`.
4. Opening an admin room marks its `chat_message` notifications for the current admin as read
   and upserts `chat_room_read_states` for this user+room. The existing global `delivery_status`
   read update stays (partner delivery ticks depend on it).
5. Assignment change (`partner_manager_service.assign_partners` / detach): optional notification
   for the new admin `Вам закреплены партнёры` with link `/admin/partners`; do not spam old admin.
6. No changes to partner-side unread/notification behaviour.

## Frontend
- `pages/AdminChat.tsx`: if the URL has `?room=<id>`, select that room after rooms load
  (bell notification link). Keep current selection logic otherwise.
- `NotificationBell` link already navigates; no redesign needed.
- Room list/badge numbers come from the API; verify no client-side recomputation overrides them.

## Tests
- partner message -> notification only for manager; no manager -> all admins; other admin gets none.
- dedup: second message same room keeps one unread row and updates text.
- unread-count (колокольчик) по уведомлениям; список комнат — по сообщениям и своему
  `last_read_at`, поэтому у второго админа счётчик не обнуляется, пока он сам не откроет чат.
- суперадмин видит число непрочитанных сообщений в «Рабочих вопросах», даже если
  уведомление адресовано ответственному админу.
- opening room marks notifications read (per admin, other admin unaffected).
- assignment notification (if implemented) and no Bitrix imports.
- Existing partner delivery_status behaviour unchanged.

## DoD
- ruff/format clean; new tests pass on a fresh DB.
- `npm run typecheck`, `npm run build`, `npm test` pass.
- No Bitrix changes, no commit.
