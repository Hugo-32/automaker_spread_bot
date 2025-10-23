import { Logger } from '@nestjs/common';
import {
  WebSocketGateway, OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect,
  WebSocketServer, SubscribeMessage, MessageBody, ConnectedSocket
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { SpreadEventPayload } from './events';

@WebSocketGateway({
  namespace: '/signals',     // http://localhost:3000/signals (socket.io namespace)
  cors: { origin: "*", // Разрешить все источники
    methods: ["GET", "POST"]
  },
  transports: ['websocket', 'polling']     // локально — без ограничений
})
export class SignalsGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(SignalsGateway.name);

  @WebSocketServer() server: Server;

  afterInit() {
    this.logger.log(`🚀 WS Gateway initialized at namespace /signals`);
    this.logger.log(`🔌 WebSocket server is ready for connections`);
  }
  
  handleConnection(client: Socket) {
    this.logger.log(`✅ Client connected: ${client.id}`);
    this.logger.log(`📡 Client IP: ${client.handshake.address}`);
    
    const network = (client.handshake.query?.network as string) || '';
    const symbol  = (client.handshake.query?.symbol  as string) || '';
    if (network) client.join(`net:${network.toLowerCase()}`);
    if (symbol)  client.join(`sym:${symbol.toUpperCase()}`);
    
    // Отправляем тестовое сообщение
    client.emit('test', { message: 'Connection established', timestamp: Date.now() });
  }
  
  handleDisconnect(client: Socket) {
    this.logger.log(`❌ Client disconnected: ${client.id}`);
  }

  broadcast(payload: SpreadEventPayload) {
    const rooms = [
      `net:${payload.network.toLowerCase()}`,
      `sym:${payload.symbol.toUpperCase()}`
    ];

    this.server.emit('spread', payload);
  }

  // Heartbeat (необязательно)
  @SubscribeMessage('ping')
  handlePing(@MessageBody() data: any, @ConnectedSocket() client: Socket) {
    client.emit('pong', { ts: Date.now() });
  }
}
