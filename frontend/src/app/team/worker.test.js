// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
it('deduplicates notifications, routes clicks to the right message and stops after logout', async () => {
    const events = {};
    const storage = new Map();
    const cache = {
        put: (k, r) => storage.set(k, r),
        match: (k) => storage.get(k)?.clone(),
        keys: () => Array.from(storage.keys())
    };
    const showNotification = vi.fn();
    const openWindow = vi.fn();
    const worker = {
        location: { origin: 'https://example.org' },
        clients: { matchAll: async () => [], openWindow },
        registration: { showNotification, getNotifications: async () => [] },
        addEventListener: (name, fn) => { events[name] = fn; }
    };
    runInNewContext(readFileSync('public/team-sw.js', 'utf8'), {
        self: worker, URL, Response, caches: { open: async () => cache, delete: async () => storage.clear() }
    });
    async function emit(name, payload) {
        let pending;
        events[name]({ ...payload, waitUntil: (work) => { pending = work; } });
        await pending;
    }
    await emit('message', { data: { type: 'account', uid: 'user1' } });
    const push = { data: { json: () => ({ user: 'user1', event: 'post1', room: 'abc', seq: 12 }) } };
    await emit('push', push);
    await emit('push', push);
    expect(showNotification).toHaveBeenCalledTimes(1);
    const options = showNotification.mock.calls[0][1];
    expect(options.body).toEqual('Новое сообщение');
    const click = { notification: { data: options.data, close: vi.fn() } };
    await emit('notificationclick', click);
    expect(openWindow).toHaveBeenCalledWith('https://example.org/admin/chat/team?room=abc&seq=12');
    await emit('message', { data: { type: 'logout' } });
    await emit('message', { data: { type: 'account', uid: 'user2' } });
    await emit('push', push);
    await emit('notificationclick', click);
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(openWindow).toHaveBeenCalledTimes(1);
});
