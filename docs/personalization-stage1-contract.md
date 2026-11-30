# Personalization — stage 1 implementation contract

Worktree: `/Users/anastasia/Desktop/Кабинет/work/real-cabinet-personalization`
Branch: `feature/personalization` (already created; work only here).
Do NOT deploy, push, or commit. Do not touch `docs/news/` or unrelated features.
Database is not running locally; write tests but expect `pytest` to be blocked. Still run
`ruff` / `mypy` (backend) and `npm run typecheck` / `npm run build` (frontend).

## Goal (stage 1)
1. Avatar upload for partner and admin; avatars in chat (messages, room list, header), sidebar, profile.
2. "About me" profile: position, phone, bio (<= 280 chars in UI), working hours, telegram, whatsapp.
3. Super-admin assigns partners to an admin from the admin card: multi-select dropdown, unlimited partners.
   One partner has exactly one admin. Only super_admin can change. Regular admin sees but cannot change.
   If a partner is already assigned to another admin, selecting them reassigns (history/audit record).

## Data model
`users` add nullable columns:
- `avatar_key` varchar(500)
- `position` varchar(120)
- `phone` varchar(30)
- `bio` varchar(500)
- `working_hours` varchar(120)
- `telegram` varchar(120)
- `whatsapp` varchar(30)

`partners` add:
- `manager_user_id` uuid nullable FK `users.id` ON DELETE SET NULL, indexed
- `manager_assigned_at` timestamptz nullable
- `manager_assigned_by` uuid nullable FK `users.id` ON DELETE SET NULL

Alembic migration with `down_revision = "b3d7f1c9a2e4"`.

## API (all under /api/v1)
### Profile
- `GET /profile` (any authenticated) ->
  `{id, email, full_name, role, position, phone, bio, working_hours, telegram, whatsapp, avatar_url,
    company_name, company_inn, region}` (company_* null for staff).
- `PATCH /profile` body `{full_name?, position?, phone?, bio?, working_hours?, telegram?, whatsapp?}` ->
  same shape as GET. Trim, enforce lengths, bio <= 500 in DB / 280 recommended.
- `PUT /profile/avatar` multipart field `file` (JPEG/PNG/WebP, <= 5 MB) -> `{avatar_url}`.
  Store in S3 key `avatars/{user_id}/{uuid}.{ext}`; delete previous key. Presigned URL (1h).
- `DELETE /profile/avatar` -> 204.
- `GET /profile/manager` (partner only) -> `{id, full_name, position, avatar_url, phone,
  working_hours, telegram, whatsapp, bio}` or `null`. This is `partner.manager_user_id`.

### Admin assignment (super_admin only)
- `GET /admin/users/{admin_id}/partners` -> `{admin: {id, full_name, email, position, avatar_url},
  partners: [{id, company_name, region, status, clients_count}]}`.
- `PUT /admin/users/{admin_id}/partners` body `{partner_ids: [uuid, ...]}` -> same response.
  Adds/reassigns those partners to this admin; unlimited count. Other partners stay untouched.
- `DELETE /admin/users/{admin_id}/partners/{partner_id}` -> 204.
- `GET /admin/partners` (existing) must add `manager_id` and `manager_name` to each item.
- Every change: `audit_log` action `partner_manager_assigned` / `partner_manager_unassigned`
  with actor, partner, admin, previous manager.

### Chat
- `ChatMessageRead` add `sender_name: str | null`, `sender_avatar_url: str | null`.
  Enrich in `_msg_to_read` call sites (partner chat, admin chat) by batching sender users.
  Include fields in WS payload (`_message_payload`).
- `ChatRoomRead` add `partner_avatar_url: str | null` (admin room list; for partner rooms can be null).
- Partner chat header uses `GET /profile/manager` for the `admin` room.
- Admin chat header/room list uses partner name/avatar from the API.

## Frontend
- New shared `Avatar` component: image if `src`, else initials on brand gradient; sizes.
- Profile pages:
  - partner route `/dashboard/profile`, admin route `/admin/profile`;
  - add "Профиль" item to both sidebars (partner nav and admin menu);
  - avatar upload with center-crop to 512x512 JPEG in canvas, preview, remove;
  - fields above, company read-only for partner; save via PATCH; toast on success;
  - a small chat preview card.
- Chat:
  - partner Chat page: `admin` room shows assigned admin name/avatar/role in header and room list;
  - message bubbles show sender avatar for incoming messages;
  - admin AdminChat page: partner avatar in room list and header, sender avatars where available.
- Admin:
  - `AdminAdmins` list rows link to a new admin card page `/admin/admins/:id`;
  - admin card page (super_admin only) shows admin info + "Партнёры" list and "Добавить партнёров"
    dropdown with search, checkboxes, "Выбрать всех", selected count, unlimited selection,
    current admin tag for busy partners; remove (x) per partner;
  - regular admin: no controls (route guard or read-only 403 handling).
- Partner card (AdminPartnerDetails): read-only block "Персональный администратор" with avatar/name or "не закреплён".
- Sidebars show current user's avatar instead of initials where possible.

## Existing patterns to reuse
- Backend: `app/core/dependencies.require_role`, `app/services/s3_service.py`,
  `app/services/audit.audit_log`, `app/core/exceptions`, `app/schemas` pydantic v2.
- Frontend: `react-query`, `sonner` toasts, `lucide-react`, `@/app/components/ui/*`,
  `apiClient` from `api/client.ts`, Tailwind classes used in existing pages.
- Presigned URLs are already used for chat attachments.

## Definition of done
- Backend: models + migration + endpoints + tests; `ruff check`/`ruff format --check` pass.
- Frontend: pages/components wired; `npm run typecheck` and `npm run build` pass.
- No unrelated files changed, no commit.
