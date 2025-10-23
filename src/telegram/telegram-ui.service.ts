// src/telegram/telegram-ui.service.ts
import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Telegraf, Markup, Context, session } from 'telegraf';
import { Update } from 'telegraf/types';
import { UsersService } from '../users/users.service';
import { UpdateUserDto } from '../dto/update-user.dto';


interface MySession {
  action?: string;
  tempData?: any;
}

interface MyContext<U extends Update = Update> extends Context<U> {
  session: MySession;
}

@Injectable()
export class TelegramUIService implements OnModuleInit {
  private readonly logger = new Logger(TelegramUIService.name);
  private bot: Telegraf<MyContext>;
  private readonly uiBotToken: string;

  constructor(
    private configService: ConfigService,
    private usersService: UsersService,
  ) {
    this.uiBotToken = this.configService.get<string>('TELEGRAM_UI_BOT_TOKEN');
    
    if (this.uiBotToken) {
      this.bot = new Telegraf<MyContext>(this.uiBotToken);
      this.setupSession();
      this.setupHandlers();
    }
  }

  async onModuleInit() {
    if (this.bot) {
      await this.bot.launch();
      this.logger.log('Telegram UI Bot started successfully');
    } else {
      this.logger.warn('TELEGRAM_UI_BOT_TOKEN not provided - UI bot disabled');
    }
  }

  private setupSession() {
    this.bot.use(session({ defaultSession: (): MySession => ({}) }));
  }

  private setupHandlers() {
    // Стартовое сообщение
    this.bot.start(this.handleStart.bind(this));
    
    // Главное меню
    this.bot.command('menu', this.showMainMenu.bind(this));
    
    // Просмотр профиля
    this.bot.action('view_profile', this.handleViewProfile.bind(this));
    
    // Редактирование данных
    this.bot.action('edit_profile', this.handleEditProfile.bind(this));
    
    // Обработчики для каждого поля
    this.bot.action(/edit_(.+)/, this.handleEditField.bind(this));
    
    // Обработчики ввода данных
    this.bot.on('text', this.handleTextInput.bind(this));
    
    // Отмена действий
    this.bot.action('cancel', this.handleCancel.bind(this));
    
    // Назад в меню
    this.bot.action('main_menu', this.showMainMenu.bind(this));
    
    // Обновление статистики
    this.bot.action('update_stats', this.handleUpdateStats.bind(this));
  }

  async handleStart(ctx: MyContext) {
    const tgId = ctx.from?.id.toString();
    
    if (!tgId) {
      await ctx.reply('❌ Не удалось определить ваш Telegram ID');
      return;
    }
    
    try {
      // Проверяем, есть ли пользователь в базе
      await this.usersService.findByTgId(tgId);
      await this.showMainMenu(ctx);
    } catch (error) {
      // Пользователь не найден - предлагаем зарегистрироваться
      await ctx.reply(
        '👋 Добро пожаловать в EQFLORER!\n\n' +
        '❌ Ваш профиль не найден в системе.\n\n' +
        'Для регистрации пожалуйста обратитесь к администратору или используйте веб-интерфейс.',
        Markup.keyboard([['📱 Меню']]).resize()
      );
    }
  }

  async showMainMenu(ctx: MyContext) {
    const menu = Markup.keyboard([
        ['Статус'],
      ['👤 Мой профиль', '⚙️ Настройки'],
    ]).resize();

    await ctx.reply(
      '🏠 Главное меню EQFLORER\n\nВыберите действие:',
      menu
    );
  }

  async handleViewProfile(ctx: MyContext) {
    const tgId = ctx.from?.id.toString();
    
    this.logger.log(`handleViewProfile called. ctx.from:`, ctx.from);
    this.logger.log(`tgId extracted:`, tgId);
  
    if (!tgId) {
      await ctx.reply('❌ Не удалось определить ваш Telegram ID');
      return;
    }
  
    try {
      this.logger.log(`Searching for user with tgId: ${tgId}`);
      const user = await this.usersService.findByTgId(tgId);
      this.logger.log(`User found: ${user ? 'yes' : 'no'}`);
  
      if (!user) {
        await ctx.reply('❌ Профиль не найден. Пожалуйста, зарегистрируйтесь через веб-интерфейс или обратитесь к администратору.');
        return;
      }
  
      // Функция для экранирования Markdown символов
      const escapeMarkdown = (text: string | number | null | undefined): string => {
        if (text === null || text === undefined) return 'не установлен';
        return String(text).replace(/[*_`[\]()]/g, '\\$&');
      };
  
      const profileText = `
  👤 *Ваш профиль EQFLORER*
  
  📱 *Telegram ID:* ${escapeMarkdown(user.tg_id)}
  ⚡ *Плечо:* ${escapeMarkdown(user.leverage)}x
  📈 *Мин\\. спред:* ${escapeMarkdown(user.min_spread)}%
  📉 *Макс\\. спред:* ${escapeMarkdown(user.max_spread)}
  💰 *Позиция:* $${escapeMarkdown(user.value_in_position)}
  🏢 *MCAP:* $${escapeMarkdown(user.mcap.toLocaleString())}
  💧 *Ликвидность:* $${escapeMarkdown(user.liquidity.toLocaleString())}
  
  📊 *Объемы:*
  \\- 5м: ${user.vol_5m ? `$${escapeMarkdown(user.vol_5m.toLocaleString())}` : 'не установлен'}
  \\- 1ч: ${user.vol_1h ? `$${escapeMarkdown(user.vol_1h.toLocaleString())}` : 'не установлен'}
  \\- 24ч: ${user.vol_24h ? `$${escapeMarkdown(user.vol_24h.toLocaleString())}` : 'не установлен'}
  
  🔄 *Прокси:* ${escapeMarkdown(user.proxy)}
  
  *Обновлено:* ${escapeMarkdown(user.updatedAt.toLocaleString('ru-RU'))}
      `.trim();
  
      const buttons = Markup.inlineKeyboard([
        [Markup.button.callback('✏️ Редактировать настройки', 'edit_profile')],
        [Markup.button.callback('📊 Обновить данные', 'update_stats')],
        [Markup.button.callback('🏠 Главное меню', 'main_menu')]
      ]);
  
      if (ctx.callbackQuery) {
        await ctx.editMessageText(profileText, { 
          parse_mode: 'Markdown' as const,
          ...buttons 
        });
      } else {
        await ctx.replyWithMarkdown(profileText, buttons);
      }
    } catch (error) {
      this.logger.error(`Error finding user with tgId ${tgId}:`, error);
      await ctx.reply('❌ Профиль не найден. Пожалуйста, зарегистрируйтесь через веб-интерфейс или обратитесь к администратору.');
    }
  }

  async handleEditProfile(ctx: MyContext) {
    const buttons = Markup.inlineKeyboard([
      [Markup.button.callback('⚡ Плечо', 'edit_leverage')],
      [Markup.button.callback('📈 Мин. спред', 'edit_min_spread')],
      [Markup.button.callback('📉 Макс. спред', 'edit_max_spread')],
      [Markup.button.callback('💰 Размер позиции', 'edit_value_in_position')],
      [Markup.button.callback('🏢 MCAP', 'edit_mcap')],
      [Markup.button.callback('💧 Ликвидность', 'edit_liquidity')],
      [Markup.button.callback('📊 Объем 5м', 'edit_vol_5m')],
      [Markup.button.callback('📊 Объем 1ч', 'edit_vol_1h')],
      [Markup.button.callback('📊 Объем 24ч', 'edit_vol_24h')],
      [Markup.button.callback('🔄 Прокси', 'edit_proxy')],
      [Markup.button.callback('🔙 Назад к профилю', 'view_profile')],
      [Markup.button.callback('🏠 Главное меню', 'main_menu')]
    ]);
  
    // Проверяем, можем ли мы редактировать сообщение
    if (ctx.callbackQuery) {
      // Это callback query - можем редактировать
      await ctx.editMessageText(
        '⚙️ *Редактирование настроек EQFLORER*\n\nВыберите параметр для изменения:',
        { 
          parse_mode: 'Markdown' as const,
          ...buttons 
        }
      );
    } else {
      // Это обычное сообщение - отправляем новое
      await ctx.reply(
        '⚙️ *Редактирование настроек EQFLORER*\n\nВыберите параметр для изменения:',
        { 
          parse_mode: 'Markdown' as const,
          ...buttons 
        }
      );
    }
  }

  async handleEditField(ctx: MyContext) {
    // Исправляем доступ к match через callbackQuery
    if (!ctx.callbackQuery || !('data' in ctx.callbackQuery)) {
      await ctx.reply('❌ Ошибка обработки запроса');
      return;
    }

    const match = ctx.callbackQuery.data.match(/edit_(.+)/);
    if (!match) {
      await ctx.reply('❌ Неизвестное действие');
      return;
    }

    const field = match[1];
    ctx.session.action = `editing_${field}`;
    
    const fieldLabels: { [key: string]: string } = {
      leverage: '⚡ Кредитное плечо',
      min_spread: '📈 Минимальный спред',
      max_spread: '📉 Максимальный спред',
      value_in_position: '💰 Размер позиции (USD)',
      mcap: '🏢 Рыночная капитализация (MCAP)',
      liquidity: '💧 Ликвидность',
      vol_5m: '📊 Объем за 5 минут',
      vol_1h: '📊 Объем за 1 час',
      vol_24h: '📊 Объем за 24 часа',
      proxy: '🔄 Прокси сервер'
    };

    const examples: { [key: string]: string } = {
      leverage: 'Пример: 10 (от 1 до 100)',
      min_spread: 'Пример: 0.5 (в процентах)',
      max_spread: 'Пример: 5.0 (в процентах)',
      value_in_position: 'Пример: 1000 (в долларах)',
      mcap: 'Пример: 50000000',
      liquidity: 'Пример: 1000000',
      vol_5m: 'Пример: 50000',
      vol_1h: 'Пример: 600000',
      vol_24h: 'Пример: 15000000',
      proxy: 'Пример: http://user:pass@proxy.com:8080'
    };

    const message = `
✏️ *Редактирование: ${fieldLabels[field]}*

${examples[field]}

Введите новое значение:
    `.trim();

    const buttons = Markup.inlineKeyboard([
      [Markup.button.callback('❌ Отмена', 'edit_profile')]
    ]);

    await ctx.editMessageText(message, { 
      parse_mode: 'Markdown' as const,
      ...buttons 
    });
  }

  async handleTextInput(ctx: MyContext) {
    // Проверяем, что сообщение содержит текст
    if (!('text' in ctx.message)) {
      return;
    }

    const messageText = ctx.message.text;

    if (!ctx.session.action) {
      // Обработка обычных сообщений
      if (messageText === '👤 Мой профиль') {
        await this.handleViewProfile(ctx);
      } else if (messageText === '⚙️ Настройки') {
        await this.handleEditProfile(ctx);
      } else if (messageText === '📱 Меню') {
        await this.showMainMenu(ctx);
      }
      return;
    }

    // Обработка ввода данных для редактирования
    const field = ctx.session.action.replace('editing_', '');
    
    try {
      const tgId = ctx.from?.id.toString();
      if (!tgId) {
        await ctx.reply('❌ Не удалось определить ваш Telegram ID');
        return;
      }

      const user = await this.usersService.findByTgId(tgId);
      
      const updateData: UpdateUserDto = {};
      
      // Парсим значение в зависимости от типа поля
      switch (field) {
        case 'leverage':
          updateData.leverage = this.parseNumber(messageText, 1, 100);
          break;
        case 'min_spread':
        case 'max_spread':
          updateData[field] = this.parseFloat(messageText);
          break;
        case 'value_in_position':
        case 'mcap':
        case 'liquidity':
        case 'vol_5m':
        case 'vol_1h':
        case 'vol_24h':
          updateData[field] = this.parseNumber(messageText);
          break;
        case 'proxy':
          updateData.proxy = messageText;
          break;
        default:
          throw new Error(`Неизвестное поле: ${field}`);
      }

      await this.usersService.update(user.id, updateData);
      
      ctx.session.action = undefined;
      
      await ctx.reply('✅ Настройка успешно обновлена!');
      await this.handleViewProfile(ctx);
      
    } catch (error) {
      this.logger.error(`Error updating user field ${field}:`, error);
      await ctx.reply('❌ Ошибка при обновлении. Пожалуйста, проверьте введенные данные и попробуйте снова.');
    }
  }

  async handleCancel(ctx: MyContext) {
    ctx.session.action = undefined;
    await this.handleEditProfile(ctx);
  }

  async handleUpdateStats(ctx: MyContext) {
    await ctx.answerCbQuery('🔄 Обновление данных...');
    await this.handleViewProfile(ctx);
  }

  // Вспомогательные методы
  private parseNumber(value: string, min?: number, max?: number): number {
    const num = parseInt(value.replace(/[^\d]/g, ''));
    if (isNaN(num)) throw new Error('Неверный формат числа');
    if (min !== undefined && num < min) throw new Error(`Число должно быть не меньше ${min}`);
    if (max !== undefined && num > max) throw new Error(`Число должно быть не больше ${max}`);
    return num;
  }

  private parseFloat(value: string): number {
    const num = parseFloat(value.replace(',', '.'));
    if (isNaN(num)) throw new Error('Неверный формат числа');
    if (num < 0) throw new Error('Число должно быть положительным');
    return num;
  }
}