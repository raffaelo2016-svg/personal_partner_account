# Personalization — stage 2 (emoji) contract

Worktree: `/Users/anastasia/Desktop/Кабинет/work/real-cabinet-personalization`
Branch: `feature/personalization` (stage 1 is committed as `d1d89f9`).
Do NOT deploy, push, or commit. Do not touch `.env`, `docs/news/`, or unrelated features.
**Do not change anything under `backend/app/integrations/bitrix24/` or add Bitrix calls.**
The cabinet works with Bitrix in production, but this stage is cabinet-only: no Bitrix sync,
no text fallbacks, no new integration work.

## Goal
Custom URITECH emoji set + standard emoji picker in the cabinet chat.
Partners and admins can send emoji; admins manage the brand set.

## Data model
New table `custom_emojis`:
- `id` uuid pk
- `code` varchar(32) unique not null — used in message text as `:code:`
- `name` varchar(60) not null
- `s3_key` varchar(500) not null
- `mime_type` varchar(100) not null
- `size` integer not null
- `is_active` boolean not null default true
- `sort_order` integer not null default 0
- `created_by` uuid nullable FK users.id ON DELETE SET NULL
- created_at/updated_at from TimestampMixin

Alembic migration down_revision = current head (`e5c1a7d93b04`).

## API (prefix /api/v1)
- `GET /emoji` (any authenticated) -> active list ordered by sort_order, name:
  `[{id, code, name, url}]` (presigned URL, 24h).
- `GET /admin/emoji` (`admin`/`super_admin`) -> all items incl. inactive, plus `is_active`, `sort_order`, `size`, `mime_type`, `created_at`.
- `POST /admin/emoji` multipart: `file`, `name` (2..60), `code` (optional; `[a-z0-9_]{2,32}`; default generated from name or `emoji_<n>`; must be unique) -> item.
  Validate PNG/WebP/GIF by magic bytes, <= 512 KB. Store key `emoji/{uuid}.{ext}`.
- `PATCH /admin/emoji/{id}` JSON `{name?, code?, is_active?, sort_order?}` -> item.
- `DELETE /admin/emoji/{id}` -> 204, delete S3 object.
- Validation errors: 400/413/415 via existing exceptions; duplicate code -> 400/409.
- No changes to chat message storage: message text keeps `:code:` as plain text (already escaped).

## Frontend
1. `renderChatText` (extend/replace `utils/chatText.tsx` usage where message text is rendered in
   partner and admin chat): parse `:code:` tokens using the emoji catalog, render 22–24px image inline;
   unknown codes stay literal. Preserve existing line breaks/escaping behavior.
2. `api/emoji.ts` + `hooks/useEmoji` (react-query): catalog, admin list, upload, update, delete.
3. `EmojiPicker` component:
   - tabs "ЮРИТЕХ" (custom grid from catalog) and "Эмодзи" (standard curated set);
   - standard categories (смайлы, жесты, документы, деньги, время) + search + "часто используемые"
     persisted in localStorage;
   - inserts unicode emoji or `:code:` at the input cursor; closes on pick/Escape/outside click.
4. Chat composers (`pages/Chat.tsx`, `pages/AdminChat.tsx`): emoji button opens picker; insert at cursor.
5. Admin page `/admin/emoji` ("Эмодзи" in AdminLayout, admins only): grid of custom emoji with
   upload (file + name + auto code), active toggle, delete; requirement note 128×128/512 KB.
   Route in `routes.tsx`.
6. Keep visual style consistent (rounded-xl cards, blue-600, gray palette); no new dependencies.

## Tests
Backend: list active only, admin upload validation (type/size), duplicate code, partner forbidden,
update/delete, S3 mocked. Frontend: renderer splits known/unknown codes; picker insert logic if practical.

## Definition of done
- `ruff check`/format pass; `pytest --collect-only` works; new tests pass on a fresh DB.
- `npm run typecheck`, `npm run build`, `npm test` pass.
- No Bitrix files changed. No commit.
