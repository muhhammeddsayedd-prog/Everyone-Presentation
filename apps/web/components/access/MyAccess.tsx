'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { useMyAccessRead, type MyAccessState } from './access-api';

/* The signed-in person's c25 access (GET /me/access: kind, is_admin), read once per person for the whole app. Outside
   the provider (or before c25 is live) it is 'absent' and the screens keep their earlier behaviour. */
const MyAccessContext = createContext<MyAccessState>({ status: 'absent' });

export function MyAccessProvider({ owner, children }: { owner: string | null; children: ReactNode }) {
  const state = useMyAccessRead(owner);
  return <MyAccessContext.Provider value={state}>{children}</MyAccessContext.Provider>;
}
export const useMyAccess = () => useContext(MyAccessContext);
