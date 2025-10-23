import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'events';
import { SpreadEventPayload } from '../realtime/events';

@Injectable()
export class EventEmitterService extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(100); // Увеличиваем лимит слушателей
  }

  emitSpreadEvent(payload: SpreadEventPayload) {
    this.emit('spread', payload);
  }

  emitTestEvent(data: any) {
    this.emit('test', data);
  }
}