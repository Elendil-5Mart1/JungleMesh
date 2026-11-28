//* Red unread badge, Discord-style (capped at 99+): friends and rooms in the home window, channels in a room
export const Badge = ({ count }: { count?: number }) =>
  count ? <span className="badge">{count > 99 ? '99+' : count}</span> : null
