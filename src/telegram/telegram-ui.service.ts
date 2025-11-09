// src/telegram/telegram-ui.service.ts
import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Telegraf, Markup, Context, session } from 'telegraf';
import { Update } from 'telegraf/types';
import { UsersService } from '../users/users.service';
import { UpdateUserDto } from '../dto/update-user.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { MexcService } from '../exchanges/mexc.service';
import { PositionWsConsumer } from '../position/position.consumer';

interface MySession {
  action?: string;
  tempData?: any;
  listType?: 'blacklist' | 'whitelist';
  currentPage?: number;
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
    private prisma: PrismaService,
    private mexcService: MexcService,
    private positionWsConsumer: PositionWsConsumer,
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
    
    // Обработчик кнопки "Статус"
    this.bot.hears('Выключен 🔴', this.handleStatus.bind(this));

    this.bot.hears('Включен 🟢', this.handleStatus.bind(this));
    // Редактирование данных
    this.bot.action('edit_profile', this.handleEditProfile.bind(this));
    
  // Главное меню списков
  this.bot.action('manage_lists', this.handleManageLists.bind(this));

  // Новые подменю
  this.bot.action('whitelist_menu', this.handleWhitelistMenu.bind(this));
  this.bot.action('blacklist_menu', this.handleBlacklistMenu.bind(this));

  // Просмотр/добавление уже есть у тебя:
  this.bot.action('view_blacklist', this.handleViewBlacklist.bind(this));
  this.bot.action('view_whitelist', this.handleViewWhitelist.bind(this));
  this.bot.action('add_to_blacklist', this.handleAddToBlacklist.bind(this));
  this.bot.action('add_to_whitelist', this.handleAddToWhitelist.bind(this));
    this.bot.action(/remove_from_(blacklist|whitelist)_(\d+)/, this.handleRemoveFromList.bind(this));
    this.bot.action(/list_(blacklist|whitelist)_page_(\d+)/, this.handleListPage.bind(this));
      this.bot.action('toggle_fill_margin', this.handleToggleFillMargin.bind(this));
  this.bot.action('edit_type_open_position', this.handleEditTypeOpenPosition.bind(this));
  this.bot.action(/set_type_open_position_(.+)/, this.handleSetTypeOpenPosition.bind(this));
    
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
        '👋 Добро пожаловать в AutoMaker Spread Bot!\n\n' +
        '❌ Ваш профиль не найден в системе.\n\n' +
        'Для регистрации пожалуйста обратитесь к администратору или используйте веб-интерфейс.',
        Markup.keyboard([['📱 Меню']]).resize()
      );
    }
  }
  async handleToggleFillMargin(ctx: MyContext) {
  const tgId = ctx.from?.id.toString();
  if (!tgId) {
    await ctx.reply('❌ Не удалось определить ваш Telegram ID');
    return;
  }

  try {
    const user = await this.usersService.findByTgId(tgId);
    
    // Переключаем значение fill_margin
    const newFillMargin = !user.fill_margin;
    
    await this.usersService.update(user.id, { fill_margin: newFillMargin });
    
    const statusText = newFillMargin ? 'ВКЛ 🟢' : 'ВЫКЛ 🔴';
    await ctx.answerCbQuery(`✅ Доливка маржи ${statusText}`);
    
    // Обновляем меню редактирования
    await this.handleEditProfile(ctx);
    
  } catch (error) {
    this.logger.error('Error toggling fill margin:', error);
    await ctx.answerCbQuery('❌ Ошибка при изменении настройки');
  }
}

// В методе handleEditTypeOpenPosition
async handleEditTypeOpenPosition(ctx: MyContext) {
  const message = `
🎯 *Настройка типа открытия позиций*

Выберите тип открытия позиций:

• *Лимит (GTC) 🎯* - Good Till Cancelled (действует до отмены)
• *Маркет (IOC) ⚡* - Immediate Or Cancel (немедленно или отмена)

*Рекомендация:*
• Лимит (GTC) - для лучшего контроля цены входа
• Маркет (IOC) - для гарантированного открытия
  `.trim();

  const buttons = Markup.inlineKeyboard([
    [Markup.button.callback('🎯 Лимит (GTC)', 'set_type_open_position_LIMIT')],
    [Markup.button.callback('⚡ Маркет (IOC)', 'set_type_open_position_MARKET')],
    [Markup.button.callback('❌ Отмена', 'edit_profile')]
  ]);

  if (ctx.callbackQuery) {
    await ctx.editMessageText(message, { 
      parse_mode: 'Markdown' as const,
      ...buttons 
    });
  } else {
    await ctx.replyWithMarkdown(message, buttons);
  }
}

// В методе handleSetTypeOpenPosition
async handleSetTypeOpenPosition(ctx: MyContext) {
  if (!ctx.callbackQuery || !('data' in ctx.callbackQuery)) {
    await ctx.reply('❌ Ошибка обработки запроса');
    return;
  }

  const match = ctx.callbackQuery.data.match(/set_type_open_position_(.+)/);
  if (!match) {
    await ctx.reply('❌ Неизвестное действие');
    return;
  }

  const type = match[1];
  const tgId = ctx.from?.id.toString();
  
  if (!tgId) {
    await ctx.reply('❌ Не удалось определить ваш Telegram ID');
    return;
  }

  try {
    const user = await this.usersService.findByTgId(tgId);
    
    // Конвертируем строку в число
    const typeNumber = type === 'LIMIT' ? 1 : 3;
    
    await this.usersService.update(user.id, { type_open_position: typeNumber });
    
    const typeText = type === 'LIMIT' ? 'Лимит (GTC) 🎯' : 'Маркет (IOC) ⚡';
    await ctx.answerCbQuery(`✅ Тип открытия установлен: ${typeText}`);
    
    // Возвращаемся к меню редактирования
    await this.handleEditProfile(ctx);
    
  } catch (error) {
    this.logger.error('Error setting type open position:', error);
    await ctx.answerCbQuery('❌ Ошибка при установке типа открытия');
  }
}

async handleWhitelistMenu(ctx: MyContext) {
  const msg = `
✅ *Действия с белым списком*

Что сделать?
`.trim();

  const kb = Markup.inlineKeyboard([
    [Markup.button.callback('👁️ Просмотреть белый список', 'view_whitelist')],
    [Markup.button.callback('➕ Добавить в белый список', 'add_to_whitelist')],
    [Markup.button.callback('🔙 Назад', 'manage_lists')],
  ]);

  await ctx.editMessageText(msg, { parse_mode: 'Markdown' as const, ...kb });
}

async handleBlacklistMenu(ctx: MyContext) {
  const msg = `
🚫 *Действия с черным списком*

Что сделать?
`.trim();

  const kb = Markup.inlineKeyboard([
    [Markup.button.callback('👁️ Просмотреть черный список', 'view_blacklist')],
    [Markup.button.callback('➕ Добавить в черный список', 'add_to_blacklist')],
    [Markup.button.callback('🔙 Назад', 'manage_lists')],
  ]);

  await ctx.editMessageText(msg, { parse_mode: 'Markdown' as const, ...kb });
}


  async showMainMenu(ctx: MyContext) {
    const tgId = ctx.from?.id.toString();
    let statusIcon = '🔴';
    
    // Получаем статус пользователя для отображения иконки
    if (tgId) {
      try {
        const user = await this.usersService.findByTgId(tgId);
        statusIcon = user.active ? 'Включен 🟢' : 'Выключен 🔴';
      } catch (error) {
        // Если не удалось получить пользователя, используем иконку по умолчанию
        this.logger.warn('Could not get user status for menu icon');
      }
    }

    const menu = Markup.keyboard([
      [`${statusIcon}`],
      ['👤 Мой профиль', '⚙️ Настройки']
    ]).resize();

    await ctx.reply(
      '🏠 Главное меню AutoMaker Spread Bot\n\nВыберите действие:',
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

    // Получаем статистику по спискам
    const blacklistCount = await this.prisma.blacklist.count({
      where: { userId: user.id }
    });
    
    const whitelistCount = await this.prisma.whitelist.count({
      where: { userId: user.id }
    });

    // Функция для экранирования Markdown символов
    const escapeMarkdown = (text: string | number | null | undefined): string => {
      if (text === null || text === undefined) return 'не установлен';
      return String(text).replace(/[*_`[\]()]/g, '\\$&');
    };

    // Определяем текстовые значения для новых полей
    const fillMarginText = user.fill_margin ? 'ВКЛ 🟢' : 'ВЫКЛ 🔴';
    const typeOpenPositionText = user.type_open_position === 1 ? 'Лимит (GTC) 🎯' :' Маркет (IOC) ⚡' 
                               

    const profileText = `
👤 *Ваш профиль AutoMaker Spread Bot*

📱 *Telegram ID:* ${escapeMarkdown(user.tg_id)}
⚡ *Плечо:* ${escapeMarkdown(user.leverage)}x
📈 *Мин\\. спред:* ${escapeMarkdown(user.min_spread)}%
📉 *Макс\\. спред:* ${user.max_spread ? `${escapeMarkdown(user.max_spread)}%` : 'не установлен'}
💰 *Позиция:* $${escapeMarkdown(user.value_in_position)}
🏢 *MCAP:* $${escapeMarkdown(user.mcap.toLocaleString())}
💧 *Ликвидность:* $${escapeMarkdown(user.liquidity.toLocaleString())}

📊 *Объемы:*
\\- 5м: ${user.vol_5m ? `$${escapeMarkdown(user.vol_5m.toLocaleString())}` : 'не установлен'}
\\- 1ч: ${user.vol_1h ? `$${escapeMarkdown(user.vol_1h.toLocaleString())}` : 'не установлен'}
\\- 24ч: ${user.vol_24h ? `$${escapeMarkdown(user.vol_24h.toLocaleString())}` : 'не установлен'}

*Макс\\. кол-во позиций:* ${escapeMarkdown(user.max_count_positions)}
*Процент проскальзывания:* ${escapeMarkdown(user.max_diff)}
*Стоп-лосс:* ${escapeMarkdown(user.stop_loss)}
*Тейк-профит:* ${escapeMarkdown(user.take_profit)}

🔄 *Прокси:* ${escapeMarkdown(user.proxy)}

*💰 Доливка маржи:* ${fillMarginText}
*🎯 Тип открытия:* ${typeOpenPositionText}

📋 *Списки:*
\\- 🚫 Черный список: ${blacklistCount} символов
\\- ✅ Белый список: ${whitelistCount} символов

*Обновлено:* ${escapeMarkdown(user.updatedAt.toLocaleString('ru-RU'))}
    `.trim();

    const buttons = Markup.inlineKeyboard([
      [Markup.button.callback('✏️ Редактировать настройки', 'edit_profile')],
      [Markup.button.callback('📋 Управление списками', 'manage_lists')],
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

async handleManageLists(ctx: MyContext) {
  const tgId = ctx.from?.id.toString();
  if (!tgId) {
    await ctx.reply('❌ Не удалось определить ваш Telegram ID');
    return;
  }

  try {
    const user = await this.usersService.findByTgId(tgId);

    const [blacklistCount, whitelistCount] = await Promise.all([
      this.prisma.blacklist.count({ where: { userId: user.id } }),
      this.prisma.whitelist.count({ where: { userId: user.id } }),
    ]);

    const msg = `
📋 *Управление списками*

• 🚫 Черный список: ${blacklistCount}
• ✅ Белый список: ${whitelistCount}

Выберите, с каким списком работать:
`.trim();

    const kb = Markup.inlineKeyboard([
      [Markup.button.callback('✅ Действия с белым списком', 'whitelist_menu')],
      [Markup.button.callback('🚫 Действия с черным списком', 'blacklist_menu')],
      [Markup.button.callback('🔙 Назад к профилю', 'view_profile')],
      [Markup.button.callback('🏠 Главное меню', 'main_menu')],
    ]);

    if (ctx.callbackQuery) {
      await ctx.editMessageText(msg, { parse_mode: 'Markdown' as const, ...kb });
    } else {
      await ctx.replyWithMarkdown(msg, kb);
    }
  } catch (e) {
    this.logger.error('Error managing lists:', e);
    await ctx.reply('❌ Ошибка при загрузке списков');
  }
}


  async handleViewBlacklist(ctx: MyContext) {
    await this.showList(ctx, 'blacklist', 0);
  }

  async handleViewWhitelist(ctx: MyContext) {
    await this.showList(ctx, 'whitelist', 0);
  }

  private async showList(ctx: MyContext, listType: 'blacklist' | 'whitelist', page: number = 0) {
    const tgId = ctx.from?.id.toString();
    if (!tgId) {
      await ctx.reply('❌ Не удалось определить ваш Telegram ID');
      return;
    }

    try {
      const user = await this.usersService.findByTgId(tgId);
      const pageSize = 10;
      
      // Используем явные вызовы вместо динамического доступа
      let items: any[];
      let totalCount: number;

      if (listType === 'blacklist') {
        items = await this.prisma.blacklist.findMany({
          where: { userId: user.id },
          skip: page * pageSize,
          take: pageSize,
          orderBy: { symbol: 'asc' }
        });
        totalCount = await this.prisma.blacklist.count({
          where: { userId: user.id }
        });
      } else {
        items = await this.prisma.whitelist.findMany({
          where: { userId: user.id },
          skip: page * pageSize,
          take: pageSize,
          orderBy: { symbol: 'asc' }
        });
        totalCount = await this.prisma.whitelist.count({
          where: { userId: user.id }
        });
      }

      const totalPages = Math.ceil(totalCount / pageSize);

      const listTitle = listType === 'blacklist' ? '🚫 Черный список' : '✅ Белый список';
      const listIcon = listType === 'blacklist' ? '🚫' : '✅';

      let message = `${listTitle} (${totalCount} символов)\n\n`;

      if (items.length === 0) {
        message += 'Список пуст\n';
      } else {
        items.forEach((item, index) => {
          const num = page * pageSize + index + 1;
          message += `${num}. ${listIcon} *${item.symbol}*`;
          if (item.contract) {
            message += `\n   📝 Контракт: \`${item.contract}\``;
          }
          if (item.network) {
            message += `\n   🌐 Сеть: ${item.network}`;
          }
          message += `\n\n`;
        });
      }

      // Создаем кнопки пагинации
      const buttons = [];
      
      // Кнопки удаления для каждого элемента
      items.forEach(item => {
        buttons.push([
          Markup.button.callback(
            `🗑️ Удалить ${item.symbol}`,
            `remove_from_${listType}_${item.id}`
          )
        ]);
      });

      // Кнопки пагинации
      const paginationButtons = [];
      if (page > 0) {
        paginationButtons.push(
          Markup.button.callback('⬅️ Назад', `list_${listType}_page_${page - 1}`)
        );
      }
      if (page < totalPages - 1) {
        paginationButtons.push(
          Markup.button.callback('Вперед ➡️', `list_${listType}_page_${page + 1}`)
        );
      }
      
      if (paginationButtons.length > 0) {
        buttons.push(paginationButtons);
      }

      buttons.push([
        Markup.button.callback('➕ Добавить символ', `add_to_${listType}`),
        Markup.button.callback('🔙 Назад к спискам', 'manage_lists')
      ]);

      const keyboard = Markup.inlineKeyboard(buttons);

      if (ctx.callbackQuery) {
        await ctx.editMessageText(message, { 
          parse_mode: 'Markdown' as const,
          ...keyboard 
        });
      } else {
        await ctx.replyWithMarkdown(message, keyboard);
      }
    } catch (error) {
      this.logger.error(`Error showing ${listType}:`, error);
      await ctx.reply('❌ Ошибка при загрузке списка');
    }
  }

  async handleListPage(ctx: MyContext) {
    if (!ctx.callbackQuery || !('data' in ctx.callbackQuery)) {
      await ctx.reply('❌ Ошибка обработки запроса');
      return;
    }

    const match = ctx.callbackQuery.data.match(/list_(blacklist|whitelist)_page_(\d+)/);
    if (!match) {
      await ctx.reply('❌ Неизвестное действие');
      return;
    }

    const listType = match[1] as 'blacklist' | 'whitelist';
    const page = parseInt(match[2]);
    
    await this.showList(ctx, listType, page);
  }

  async handleAddToBlacklist(ctx: MyContext) {
    ctx.session.action = 'adding_blacklist';
    ctx.session.listType = 'blacklist';
    
    await this.showAddSymbolPrompt(ctx);
  }

  async handleAddToWhitelist(ctx: MyContext) {
    ctx.session.action = 'adding_whitelist';
    ctx.session.listType = 'whitelist';
    
    await this.showAddSymbolPrompt(ctx);
  }

  private async showAddSymbolPrompt(ctx: MyContext) {
    const listType = ctx.session.listType;
    const listName = listType === 'blacklist' ? 'черный список' : 'белый список';
    const listIcon = listType === 'blacklist' ? '🚫' : '✅';

    const message = `
${listIcon} *Добавление символа в ${listName}*

Введите данные в формате:
\`СИМВОЛ [КОНТРАКТ] [СЕТЬ]\`

*Примеры:*
• \`BTC\` - только символ
• \`ETH 0x742d35Cc... eth\` - символ + контракт + сеть
• \`SOL So1111... solana\` - символ + контракт + сеть

*Поля:*
• *СИМВОЛ* - обязательный (BTC, ETH, SOL...)
• *КОНТРАКТ* - опционально (адрес контракта)
• *СЕТЬ* - опционально (eth, bsc, base, solana...)
    `.trim();

    const buttons = Markup.inlineKeyboard([
      [Markup.button.callback('❌ Отмена', 'manage_lists')]
    ]);

    if (ctx.callbackQuery) {
      await ctx.editMessageText(message, { 
        parse_mode: 'Markdown' as const,
        ...buttons 
      });
    } else {
      await ctx.replyWithMarkdown(message, buttons);
    }
  }

  async handleRemoveFromList(ctx: MyContext) {
    if (!ctx.callbackQuery || !('data' in ctx.callbackQuery)) {
      await ctx.reply('❌ Ошибка обработки запроса');
      return;
    }

    const match = ctx.callbackQuery.data.match(/remove_from_(blacklist|whitelist)_(\d+)/);
    if (!match) {
      await ctx.reply('❌ Неизвестное действие');
      return;
    }

    const listType = match[1] as 'blacklist' | 'whitelist';
    const itemId = parseInt(match[2]);

    try {
      const tgId = ctx.from?.id.toString();
      if (!tgId) {
        await ctx.reply('❌ Не удалось определить ваш Telegram ID');
        return;
      }

      const user = await this.usersService.findByTgId(tgId);
      
      // Проверяем, что запись принадлежит пользователю
      let item: any;
      if (listType === 'blacklist') {
        item = await this.prisma.blacklist.findFirst({
          where: { 
            id: itemId,
            userId: user.id 
          }
        });
      } else {
        item = await this.prisma.whitelist.findFirst({
          where: { 
            id: itemId,
            userId: user.id 
          }
        });
      }

      if (!item) {
        await ctx.reply('❌ Запись не найдена или у вас нет прав для её удаления');
        return;
      }

      // Удаляем запись
      if (listType === 'blacklist') {
        await this.prisma.blacklist.delete({
          where: { id: itemId }
        });
      } else {
        await this.prisma.whitelist.delete({
          where: { id: itemId }
        });
      }

      await ctx.answerCbQuery(`✅ Символ ${item.symbol} удален из ${listType === 'blacklist' ? 'черного списка' : 'белого списка'}`);
      
      // Возвращаемся к просмотру списка
      if (listType === 'blacklist') {
        await this.handleViewBlacklist(ctx);
      } else {
        await this.handleViewWhitelist(ctx);
      }
    } catch (error) {
      this.logger.error(`Error removing from ${listType}:`, error);
      await ctx.answerCbQuery('❌ Ошибка при удалении');
    }
  }

 async handleEditProfile(ctx: MyContext) {
  const tgId = ctx.from?.id.toString();
  if (!tgId) {
    await ctx.reply('❌ Не удалось определить ваш Telegram ID');
    return;
  }

  try {
    const user = await this.usersService.findByTgId(tgId);
    
    // Определяем текстовые значения для новых полей
    const fillMarginText = user.fill_margin ? 'ВКЛ 🟢' : 'ВЫКЛ 🔴';
    const typeOpenPositionText = user.type_open_position === 1 ? 'Лимит (GTC) 🎯' : 'Маркет (IOC) ⚡'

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
      [Markup.button.callback('🔄 Макс. кол-во позиций', 'edit_max_count_positions')],
      [Markup.button.callback('🔄 Процент проскальзывания', 'edit_max_diff')],
      [Markup.button.callback('🔄 Стоп-лосс', 'edit_stop_loss')],
      [Markup.button.callback('🔄 Тейк-профит', 'edit_take_profit')],
      // Новые кнопки для управления дополнительными полями
      [Markup.button.callback(`💰 Доливка маржи: ${fillMarginText}`, 'toggle_fill_margin')],
      [Markup.button.callback(`🎯 Тип открытия: ${typeOpenPositionText}`, 'edit_type_open_position')],
      [Markup.button.callback('📋 Управление списками', 'manage_lists')],
      [Markup.button.callback('🔙 Назад к профилю', 'view_profile')],
      [Markup.button.callback('🏠 Главное меню', 'main_menu')]
    ]);

    if (ctx.callbackQuery) {
      await ctx.editMessageText(
        '⚙️ *Редактирование настроек AutoMaker Spread Bot*\n\nВыберите параметр для изменения:',
        { 
          parse_mode: 'Markdown' as const,
          ...buttons 
        }
      );
    } else {
      await ctx.reply(
        '⚙️ *Редактирование настроек AutoMaker Spread Bot*\n\nВыберите параметр для изменения:',
        { 
          parse_mode: 'Markdown' as const,
          ...buttons 
        }
      );
    }
  } catch (error) {
    this.logger.error('Error loading user for edit profile:', error);
    await ctx.reply('❌ Ошибка при загрузке профиля');
  }
}

  async handleEditField(ctx: MyContext) {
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
  
  // Пропускаем специальные поля, которые обрабатываются отдельно
  if (field === 'fill_margin' || field === 'type_open_position') {
    return; // Эти поля обрабатываются отдельными обработчиками
  }
  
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
    proxy: '🔄 Прокси сервер',
    max_count_positions: '🔄 Макс. кол-во позиций',
    max_diff: '🔄 Процент проскальзывания',
    stop_loss: '🔄 Стоп-лосс',
    take_profit: '🔄 Тейк-профит',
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
    proxy: 'Пример: login:password@ip:port',
    max_count_positions: 'Пример: 3',
    max_diff: 'Пример: 5',
    stop_loss: 'Пример: 10',
    take_profit: 'Пример: 20',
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

  async handleStatus(ctx: MyContext) {
    const tgId = ctx.from?.id.toString();
    
    if (!tgId) {
      await ctx.reply('❌ Не удалось определить ваш Telegram ID');
      return;
    }
  
    try {
      const user = await this.usersService.findByTgId(tgId);
      
      // Если пользователь активен и пытается выключить - просто выключаем
      if (user.active) {
        await this.usersService.update(user.id, { active: false });
        await ctx.reply(
          '✅ Бот выключен 🔴\n\nБот был успешно остановлен.',
          Markup.keyboard([
            ['Выключен 🔴'],
            ['👤 Мой профиль', '⚙️ Настройки']
          ]).resize()
        );
        return;
      }
      
      // Если пользователь неактивен и пытается включить - проверяем webkey
      // Проверяем, установлен ли webkey
      if (!user.webkey || user.webkey.trim() === '') {
        await ctx.reply(
          '⚠️ Webkey не установлен\n\n' +
          'Для работы бота необходимо установить webkey.\n' +
          'Пожалуйста, введите ваш webkey:',
          Markup.keyboard([['❌ Отмена']]).resize()
        );
        
        ctx.session.action = 'setting_webkey';
        return;
      }
  
      // Если webkey есть, проверяем его работоспособность
      await ctx.reply('🔄 Проверяю работоспособность webkey...');
      
      try {
        const userInfo = await this.mexcService.getInfoUser(user.webkey, user.proxy);
        
        if (userInfo && userInfo.code === 0) {
          // Webkey работает, включаем бота
          await this.usersService.update(user.id, { active: true });
          
          await ctx.reply(
            '✅ Бот включен 🟢\n\n' +
            `Webkey работает корректно.\n` +
            `Данные аккаунта загружены успешно.`,
            Markup.keyboard([
              ['Включен 🟢'],
              ['👤 Мой профиль', '⚙️ Настройки']
            ]).resize()
          );
        } else {
          throw new Error('Неверный webkey');
        }
      } catch (error) {
        this.logger.error(`Ошибка при проверке webkey:`, error);
        
        // Если webkey невалидный - предлагаем ввести новый прямо здесь
        await ctx.reply(
          '❌ Ваш webkey невалиден или истек\n\n' +
          'Для работы бота необходимо установить рабочий webkey.\n' +
          'Пожалуйста, введите новый webkey:',
          Markup.keyboard([['❌ Отмена']]).resize()
        );
        
        // Устанавливаем действие для ввода webkey
        ctx.session.action = 'setting_webkey';
      }
      
    } catch (error) {
      this.logger.error(`Error handling status:`, error);
      await ctx.reply('❌ Ошибка при обработке запроса');
    }
  }

  async handleTextInput(ctx: MyContext) {
    if (!('text' in ctx.message)) {
      return;
    }

    const messageText = ctx.message.text;

    // Обработка установки webkey
    if (ctx.session.action === 'setting_webkey') {
      if (messageText === '❌ Отмена') {
        ctx.session.action = undefined;
        await this.showMainMenu(ctx);
        return;
      }

      try {
        const tgId = ctx.from?.id.toString();
        if (!tgId) {
          await ctx.reply('❌ Не удалось определить ваш Telegram ID');
          return;
        }

        const user = await this.usersService.findByTgId(tgId);
        const webkey = messageText.trim();

        if (!webkey || webkey.length < 10) {
          await ctx.reply('❌ Webkey слишком короткий. Пожалуйста, введите корректный webkey:');
          return;
        }

        // Проверяем webkey ПЕРЕД сохранением в БД
        await ctx.reply('🔄 Проверяю webkey...');
        
        try {
          const userInfo = await this.mexcService.getInfoUser(webkey, user.proxy);
          
          if (userInfo && userInfo.code === 0) {
            // Webkey прошел проверку - только теперь сохраняем в БД
            await this.usersService.update(user.id, { webkey });
            
            // Очищаем кеш валидации webkey для мгновенного эффекта
            this.positionWsConsumer.invalidateWebkeyCache(user.id);
            
            ctx.session.action = undefined;

            const newActiveStatus = user.active;
          
            const statusIcon = newActiveStatus ? 'Включен 🟢' : 'Выключен 🔴';
            
            await ctx.reply(
              '✅ Webkey успешно установлен и проверен!\n\n' +
              'Бот готов к работе.',
              Markup.keyboard([
                [`${statusIcon}`],
                ['👤 Мой профиль', '⚙️ Настройки']
              ]).resize()
            );
          } else {
            throw new Error('Неверный webkey');
          }
        } catch (error) {
          this.logger.error(`Ошибка при проверке webkey:`, error);
          
          // Webkey не прошел проверку - НЕ сохраняем, предлагаем ввести новый
          await ctx.reply(
            '❌ Webkey не прошел проверку\n\n' +
            'Возможные причины:\n' +
            '• Неверный webkey\n' +
            '• Проблемы с сетью\n' +
            '• Проблемы с прокси\n\n' +
            'Пожалуйста, введите корректный webkey:',
            Markup.keyboard([['❌ Отмена']]).resize()
          );
          // Не сбрасываем ctx.session.action, чтобы пользователь мог ввести новый webkey
        }
        
        return;
      } catch (error) {
        this.logger.error(`Error setting webkey:`, error);
        await ctx.reply(
          '❌ Ошибка при обработке запроса. Пожалуйста, введите webkey снова:',
          Markup.keyboard([['❌ Отмена']]).resize()
        );
        return;
      }
    }

    // Обработка добавления в списки
    if (ctx.session.action?.startsWith('adding_')) {
      await this.handleAddSymbolInput(ctx, messageText);
      return;
    }

    if (!ctx.session.action) {
      // Обработка обычных сообщений
      if (messageText === '👤 Мой профиль') {
        await this.handleViewProfile(ctx);
      } else if (messageText === '⚙️ Настройки') {
        await this.handleEditProfile(ctx);
      } else if (messageText === '📋 Управление списками') {
        await this.handleManageLists(ctx);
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
        case 'max_count_positions':
          updateData[field] = this.parseNumber(messageText);
          break;
        case 'max_diff':
          updateData.max_diff = this.parseFloat(messageText);
          break;
        case 'stop_loss':
          updateData.stop_loss = this.parseFloat(messageText);
          break;
        case 'take_profit':
          updateData.take_profit = this.parseFloat(messageText);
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
      await this.handleEditProfile(ctx);
      
    } catch (error) {
      this.logger.error(`Error updating user field ${field}:`, error);
      await ctx.reply('❌ Ошибка при обновлении. Пожалуйста, проверьте введенные данные и попробуйте снова.');
    }
  }

  private async handleAddSymbolInput(ctx: MyContext, messageText: string) {
    try {
      const tgId = ctx.from?.id.toString();
      if (!tgId) {
        await ctx.reply('❌ Не удалось определить ваш Telegram ID');
        return;
      }

      const user = await this.usersService.findByTgId(tgId);
      const listType = ctx.session.listType;
      
      // Парсим ввод пользователя
      const parts = messageText.trim().split(/\s+/);
      if (parts.length < 1) {
        throw new Error('Необходимо указать хотя бы символ');
      }

      const symbol = parts[0].toUpperCase();
      const contract = parts[1] || null;
      const network = parts[2] || null;

      // Проверяем, существует ли уже такая запись
      let existing: any;
      if (listType === 'blacklist') {
        existing = await this.prisma.blacklist.findFirst({
          where: {
            userId: user.id,
            symbol: symbol,
            contract: contract || null,
          }
        });
      } else {
        existing = await this.prisma.whitelist.findFirst({
          where: {
            userId: user.id,
            symbol: symbol,
            contract: contract || null,
          }
        });
      }

      if (existing) {
        throw new Error('Этот символ уже есть в списке');
      }

      // Добавляем в список
      if (listType === 'blacklist') {
        await this.prisma.blacklist.create({
          data: {
            userId: user.id,
            symbol: symbol,
            contract: contract,
            network: network,
          }
        });
      } else {
        await this.prisma.whitelist.create({
          data: {
            userId: user.id,
            symbol: symbol,
            contract: contract,
            network: network,
          }
        });
      }

      ctx.session.action = undefined;
      ctx.session.listType = undefined;

      const listName = listType === 'blacklist' ? 'черный список' : 'белый список';
      await ctx.reply(`✅ Символ ${symbol} успешно добавлен в ${listName}!`);
      
      // Возвращаемся к управлению списками
      await this.handleManageLists(ctx);
      
    } catch (error) {
      this.logger.error(`Error adding symbol to list:`, error);
      await ctx.reply(`❌ Ошибка при добавлении: ${error.message}\n\nПопробуйте снова:`);
    }
  }

  async handleCancel(ctx: MyContext) {
    ctx.session.action = undefined;
    ctx.session.listType = undefined;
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