import { io, Socket } from 'socket.io-client';
import { useAuth } from '../store/auth.js';

// Socket.IO клієнт — під'єднується з access token. Використовується для
// cluster:update і job:progress повідомлень.

let socket: Socket | null = null;

export function connectSocket(): Socket {
  const token = useAuth.getState().accessToken;
  if (socket?.connected) return socket;
  if (socket) socket.disconnect();
  socket = io({
    path: '/socket.io/',
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
  });
  return socket;
}

export function getSocket(): Socket | null {
  return socket;
}

export function disconnectSocket(): void {
  socket?.disconnect();
  socket = null;
}
