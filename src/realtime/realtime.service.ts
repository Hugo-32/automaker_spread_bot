import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { SignalsGateway } from './ws.gateway';
import { SpreadEventPayload } from './events';

@Injectable()
export class RealtimeService {
  constructor(private readonly gateway: SignalsGateway) {}

  publishSpread(payload: Omit<SpreadEventPayload, 'id' | 'ts'> & Partial<Pick<SpreadEventPayload, 'id'|'ts'>>) {
    const msg: SpreadEventPayload = {
      id: payload.id ?? randomUUID(),
      ts: payload.ts ?? Date.now(),
      ...payload,
    } as SpreadEventPayload;
    this.gateway.broadcast(msg);
  }
}


//add