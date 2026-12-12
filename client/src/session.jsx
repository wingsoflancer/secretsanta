import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

// What this browser can access:
//   { joined: [groupId], members: { [groupId]: memberId }, organizerOf: [groupId] }
const SessionContext = createContext(null);
const EMPTY = { joined: [], members: {}, organizerOf: [] };

export function SessionProvider({ children }) {
  const [session, setSession] = useState(EMPTY);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(
    () =>
      api
        .get('/session')
        .then((s) => setSession({ ...EMPTY, ...s }))
        .catch(() => {})
        .finally(() => setLoaded(true)),
    []
  );
  useEffect(() => {
    refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({
      loaded,
      refresh,
      hasAccess: (gid) =>
        session.joined.includes(gid) || session.organizerOf.includes(gid) || !!session.members[gid],
      memberIn: (gid) => session.members[gid] || null,
      isMe: (gid, mid) => session.members[gid] === mid,
      isOrganizer: (gid) => session.organizerOf.includes(gid),
      /** Join with a code (from the invite link) and the group PIN; resolves to { id, name } */
      join: async (code, pin) => {
        const g = await api.post('/join', { code, pin });
        await refresh();
        return g;
      },
      loginMember: async (gid, mid, pin) => {
        const r = await api.post(`/groups/${gid}/members/${mid}/login`, { pin });
        await refresh();
        return r;
      },
      loginOrganizer: async (gid, password) => {
        const r = await api.post(`/groups/${gid}/organizer/login`, { password });
        await refresh();
        return r;
      },
      /** role: 'member' (sign out, stay in group) | 'organizer' | 'leave' (forget the group here) */
      logout: async (gid, role = 'member') => {
        await api.post('/logout', { groupId: gid, role });
        await refresh();
      },
    }),
    [session, loaded, refresh]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);
