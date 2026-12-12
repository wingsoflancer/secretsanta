import { useEffect, useState } from 'react';

// Tiny hash router:  #/  |  #/join/:code  |  #/g/:gid  |  #/g/:gid/who  |  #/g/:gid/me/:mid
export function parseHash() {
  const parts = window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'join') return { page: 'join', code: decodeURIComponent(parts[1] || '') };
  if (parts[0] === 'g' && parts[1]) {
    if (parts[2] === 'who') return { page: 'who', gid: parts[1] };
    if (parts[2] === 'me' && parts[3]) return { page: 'person', gid: parts[1], mid: parts[3] };
    return { page: 'group', gid: parts[1] };
  }
  return { page: 'home' };
}

export function useRoute() {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export const go = (path) => (window.location.hash = path);
