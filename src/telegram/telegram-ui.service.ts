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
  uiMessageId?: number;
  hasReplyKeyboard?: boolean;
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
    this.bot.action('toggle_whitelist_usage', this.handleToggleWhitelistUsage.bind(this));

    // Главное меню
    this.bot.command('menu', this.showMainMenu.bind(this));
    // Баланс + позиции
    this.bot.action('refresh_balance_positions', this.handleBalancePositions.bind(this));
    
    // Просмотр профиля
    this.bot.action('view_profile', this.handleViewProfile.bind(this));

      // Главное меню списков
  this.bot.action('manage_lists', this.handleManageLists.bind(this));
  this.bot.action('export_whitelist_json', this.handleExportWhitelistJson.bind(this));
  this.bot.action('import_whitelist_json', this.handleImportWhitelistJson.bind(this));
  // Новые подменю
  this.bot.action('whitelist_menu', this.handleWhitelistMenu.bind(this));
  this.bot.action('blacklist_menu', this.handleBlacklistMenu.bind(this));

  // 👇 ДОБАВЬ ЭТО
  this.bot.action('bulk_edit_whitelist', this.handleBulkEditWhitelist.bind(this));

    
    // Обработчик переключения статуса
    this.bot.action('toggle_status', this.handleStatus.bind(this));
    this.bot.action('start_webkey_update', this.handleStartWebkeyUpdate.bind(this));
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
  
  // Обработчики для подменю
  this.bot.action('edit_spreads', this.handleEditSpreads.bind(this));
  this.bot.action('edit_volumes', this.handleEditVolumes.bind(this));
    
    // Обработчики для каждого поля
    this.bot.action(/edit_(.+)/, this.handleEditField.bind(this));
    
    // Обработчики ввода данных
    this.bot.on('text', this.handleTextInput.bind(this));
    this.bot.on('document', this.handleDocumentImport.bind(this));
    // Отмена действий
    this.bot.action('cancel', this.handleCancel.bind(this));
    
    // Назад в меню
    this.bot.action('main_menu', this.showMainMenu.bind(this));
    
    // Обновление статистики
    this.bot.action('update_stats', this.handleUpdateStats.bind(this));

    // Обновление баланса и позиций
    
  }

async handleImportWhitelistJson(ctx: MyContext) {
  ctx.session.action = 'import_whitelist_json';
  ctx.session.listType = 'whitelist';

  const msg = `
📥 *Импорт белого списка из JSON*

Отправьте JSON в формате массива объектов:

\`\`\`json
[
  { "symbol": "BTC", "min_spread": 4, "size_in_pos": 50 },
  { "symbol": "ETH" },
  { "symbol": "SOL", "size_in_pos": 25 }
]
\`\`\`

• *symbol* — обязательное поле (строка, будет приведено к верхнему регистру)
• *min_spread* — если не указан, берётся из БАЗОВЫХ настроек пользователя (${user.min_spread}%)
• *size_in_pos* — если не указан, берётся из БАЗОВЫХ настроек пользователя ($${user.value_in_position})

⚠️ Для уже существующих символов в белом списке значения будут *обновлены*.
`.trim();

  const buttons = Markup.inlineKeyboard([
    [Markup.button.callback('❌ Отмена', 'whitelist_menu')],
  ]);

  await this.renderUiMessage(ctx, msg, { ...buttons });
  if (ctx.callbackQuery) await ctx.answerCbQuery();
}

// В методе handleTextInput исправьте блок обработки импорта:
if (ctx.session.action === 'import_whitelist_json') {
  try {
    const tgId = ctx.from?.id.toString();
    if (!tgId) {
      await this.renderUiMessage(ctx, '❌ Не удалось определить ваш Telegram ID');
      return;
    }

    const user = await this.usersService.findByTgId(tgId);

    let parsed: any;
    try {
      parsed = JSON.parse(messageText);
    } catch (e) {
      throw new Error('Не удалось разобрать JSON. Проверьте формат.');
    }

    if (!Array.isArray(parsed)) {
      throw new Error('Ожидается JSON-массив объектов, например: [ { "symbol": "BTC", ... } ]');
    }

    // Берем базовые значения из профиля пользователя
    const baseMinSpread = user.min_spread; // Из стандартных настроек
    const baseSizeInPos = user.value_in_position; // Из стандартных настроек

    let created = 0;
    let updated = 0;
    let errors = 0;

    for (const rawItem of parsed) {
      try {
        if (!rawItem || typeof rawItem !== 'object') {
          errors++;
          continue;
        }
        
        if (!rawItem.symbol) {
          errors++;
          continue;
        }

        const symbol = String(rawItem.symbol).toUpperCase().trim();
        if (!symbol) {
          errors++;
          continue;
        }

        // Используем значения из JSON если они есть, иначе берем из базовых настроек
        // min_spread - если в JSON указан, используем его, иначе берем из user.min_spread
        let min_spread = rawItem.min_spread !== undefined 
          ? Number(rawItem.min_spread) 
          : baseMinSpread;
        
        // Проверяем корректность min_spread
        if (isNaN(min_spread) || min_spread < 0) {
          min_spread = baseMinSpread; // Если некорректный, используем базовый
        }

        // size_in_pos - если в JSON указан, используем его, иначе берем из user.value_in_position
        let size_in_pos = rawItem.size_in_pos !== undefined 
          ? Number(rawItem.size_in_pos) 
          : baseSizeInPos;
        
        // Проверяем корректность size_in_pos
        if (isNaN(size_in_pos) || size_in_pos <= 0) {
          size_in_pos = baseSizeInPos; // Если некорректный, используем базовый
        }

        // Ищем существующую запись
        const existing = await this.prisma.whitelist.findFirst({
          where: { userId: user.id, symbol },
        });

        if (existing) {
          await this.prisma.whitelist.update({
            where: { id: existing.id },
            data: { 
              min_spread: Math.round(min_spread),
              size_in_pos: Math.round(size_in_pos)
            },
          });
          updated++;
        } else {
          await this.prisma.whitelist.create({
            data: {
              userId: user.id,
              symbol,
              min_spread: Math.round(min_spread),
              size_in_pos: Math.round(size_in_pos),
            },
          });
          created++;
        }
      } catch (itemError) {
        errors++;
        this.logger.error(`Error processing symbol in import:`, itemError);
      }
    }

    ctx.session.action = undefined;
    ctx.session.listType = undefined;

    let resultMessage = `✅ Импорт завершён.\nСоздано: ${created}\nОбновлено: ${updated}`;
    if (errors > 0) {
      resultMessage += `\nОшибок: ${errors}`;
    }

    ctx.session.tempData = {
      statusMessage: resultMessage,
    };

    await this.handleManageLists(ctx);
  } catch (error) {
    this.logger.error('Error importing whitelist JSON:', error);

    const msg = `❌ Ошибка при импорте: ${
      error instanceof Error ? error.message : 'проверьте JSON и попробуйте снова.'
    }`;

    const buttons = Markup.inlineKeyboard([
      [Markup.button.callback('❌ Отмена', 'whitelist_menu')],
    ]);

    await this.renderUiMessage(ctx, msg, { ...buttons });
  }

  return;
}

async handleExportWhitelistJson(ctx: MyContext) {
  const tgId = ctx.from?.id.toString();
  if (!tgId) {
    await ctx.reply('❌ Не удалось определить ваш Telegram ID');
    return;
  }

  try {
    const user = await this.usersService.findByTgId(tgId);

    const items = await this.prisma.whitelist.findMany({
      where: { userId: user.id },
      orderBy: { symbol: 'asc' },
    });

    if (!items.length) {
      const msg = '✅ Ваш белый список пуст — экспортировать пока нечего.';
      await this.renderUiMessage(ctx, msg, {
        ...Markup.inlineKeyboard([
          [Markup.button.callback('➕ Добавить в белый список', 'add_to_whitelist')],
          [Markup.button.callback('🔙 Назад', 'whitelist_menu')],
        ]),
      });
      if (ctx.callbackQuery) await ctx.answerCbQuery();
      return;
    }

    // Формируем данные для экспорта
    const data = items.map((it) => ({
      symbol: it.symbol,
      ...(it.min_spread !== user.min_spread && { min_spread: it.min_spread }),
      ...(it.size_in_pos !== user.value_in_position && { size_in_pos: it.size_in_pos }),
    })).filter(item => {
      // Фильтруем, чтобы оставить только объекты с отличными от базовых значениями
      const hasMinSpread = 'min_spread' in item;
      const hasSizeInPos = 'size_in_pos' in item;
      return hasMinSpread || hasSizeInPos;
    });

    // Если более 30 токенов - отправляем файлом
    if (items.length > 30) {
      // Создаем текстовый файл
      const fileContent = data.map(item => {
        let line = item.symbol;
        if (item.min_spread !== undefined) line += ` min_spread:${item.min_spread}`;
        if (item.size_in_pos !== undefined) line += ` size_in_pos:${item.size_in_pos}`;
        return line;
      }).join('\n');

      // Создаем временный файл или отправляем как текстовый файл
      const fileName = `whitelist_export_${new Date().toISOString().split('T')[0]}.txt`;
      
      // Отправляем как документ
      await ctx.replyWithDocument({
        source: Buffer.from(fileContent),
        filename: fileName
      }, {
        caption: `📤 Экспорт белого списка (${items.length} токенов)\n\nФайл содержит данные для импорта.`,
        ...Markup.inlineKeyboard([
          [Markup.button.callback('🔙 Назад', 'whitelist_menu')]
        ])
      });
      
    } else {
      // Если меньше 30 токенов - показываем JSON
      const json = JSON.stringify(data, null, 2);

      const msg = [
        '📤 *Экспорт белого списка*',
        '',
        `Всего токенов: ${items.length}`,
        '',
        'Ваш список в формате JSON (можно скопировать и сохранить):',
        '```json',
        json,
        '```',
        '',
        'ℹ️ В JSON включены только значения, отличные от базовых настроек.',
        'Этот JSON можно потом вставить обратно через *Импорт из JSON*.',
      ].join('\n');

      await this.renderUiMessage(ctx, msg, {
        parse_mode: 'Markdown' as const,
        ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Назад', 'whitelist_menu')]]),
      });
    }
    
    if (ctx.callbackQuery) await ctx.answerCbQuery();
  } catch (error) {
    this.logger.error('Error exporting whitelist JSON:', error);
    await this.renderUiMessage(ctx, '❌ Ошибка при экспорте белого списка', {
      ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Назад', 'whitelist_menu')]]),
    });
  }
}
// В setupHandlers() добавьте обработчик документов


// Метод для обработки импорта из файла
async handleDocumentImport(ctx: MyContext) {
  if (!ctx.message?.document) return;
  
  // Проверяем, ждем ли мы импорт
  if (ctx.session.action !== 'import_whitelist_json') return;

  try {
    const tgId = ctx.from?.id.toString();
    if (!tgId) {
      await ctx.reply('❌ Не удалось определить ваш Telegram ID');
      return;
    }

    const user = await this.usersService.findByTgId(tgId);
    
    // Получаем файл
    const file = await ctx.telegram.getFile(ctx.message.document.file_id);
    const fileUrl = `https://api.telegram.org/file/bot${this.uiBotToken}/${file.file_path}`;
    
    // Загружаем содержимое файла
    const response = await fetch(fileUrl);
    const fileContent = await response.text();
    
    // Устанавливаем содержимое как ввод пользователя
    ctx.message.text = fileContent;
    
    // Вызываем обработчик текстового ввода
    await this.handleTextInput(ctx);
    
  } catch (error) {
    this.logger.error('Error handling document import:', error);
    await ctx.reply('❌ Ошибка при обработке файла');
  }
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
      await this.ensureMainReplyKeyboard(ctx);
    } catch (error) {
      // Пользователь не найден - предлагаем зарегистрироваться
      await ctx.reply(
        '👋 Добро пожаловать в AutoMaker Spread Bot!\n\n' +
        '❌ Ваш профиль не найден в системе.\n\n' +
        'Для регистрации пожалуйста обратитесь к администратору или используйте веб-интерфейс.',
        Markup.keyboard([['🏠 Главное меню']]).resize()
      );
      ctx.session.hasReplyKeyboard = true;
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

• *GTC 🎯* - Good Till Cancelled (действует до отмены)
• *IOC ⚡* - Immediate Or Cancel (немедленно или отмена)

*Рекомендация:*
• GTC - для лучшего контроля цены входа
• IOC - для гарантированного открытия
  `.trim();

  const buttons = Markup.inlineKeyboard([
    [Markup.button.callback('🎯 GTC', 'set_type_open_position_LIMIT')],
    [Markup.button.callback('⚡ IOC', 'set_type_open_position_MARKET')],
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
    
    const typeText = type === 'LIMIT' ? 'GTC 🎯' : 'IOC ⚡';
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
    [Markup.button.callback('✏️ Массово изменить спред/размер', 'bulk_edit_whitelist')],
    [Markup.button.callback('📤 Экспорт JSON', 'export_whitelist_json')],
    [Markup.button.callback('📥 Импорт из JSON', 'import_whitelist_json')],
    [Markup.button.callback('🔙 Назад', 'manage_lists')],
  ]);

  await this.renderUiMessage(ctx, msg, { ...kb });
  if (ctx.callbackQuery) {
    await ctx.answerCbQuery();
  }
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

  await this.renderUiMessage(ctx, msg, { ...kb });
  if (ctx.callbackQuery) {
    await ctx.answerCbQuery();
  }
}


  async showMainMenu(ctx: MyContext) {
    const tgId = ctx.from?.id.toString();
    if (!tgId) {
      await ctx.reply('❌ Не удалось определить ваш Telegram ID');
      return;
    }

    try {
      const user = await this.usersService.findByTgId(tgId);
      const statusLabel = user.active ? '🟢 Включен' : '🔴 Выключен';

      const statusMessage = ctx.session.tempData?.statusMessage;
      ctx.session.tempData = undefined;

      const baseText = '🏠 Главное меню AutoMaker Spread Bot\n\nВыберите действие:';
      const menuText = statusMessage ? `${statusMessage}\n\n${baseText}` : baseText;
      const buttons = Markup.inlineKeyboard([
        [Markup.button.callback(statusLabel, 'toggle_status')],
        [Markup.button.callback('👤 Мой профиль', 'view_profile')],
        [Markup.button.callback('⚙️ Настройки', 'edit_profile')],
        [Markup.button.callback('📋 Управление списками', 'manage_lists')],
        [Markup.button.callback('💼 Баланс + позиции', 'refresh_balance_positions')],
      ]);

      await this.renderUiMessage(ctx, menuText, { ...buttons });
      if (ctx.callbackQuery) {
        await ctx.answerCbQuery();
      }
      await this.ensureMainReplyKeyboard(ctx);
    } catch (error) {
      this.logger.warn('Could not get user status for menu icon');

      const buttons = Markup.inlineKeyboard([
        [Markup.button.callback('👤 Мой профиль', 'view_profile')],
        [Markup.button.callback('⚙️ Настройки', 'edit_profile')],
        [Markup.button.callback('📋 Управление списками', 'manage_lists')],
        [Markup.button.callback('💼 Баланс + позиции', 'refresh_balance_positions')], // Новая кнопка
      ]);

      await this.renderUiMessage(ctx, '🏠 Главное меню AutoMaker Spread Bot\n\nВыберите действие:', { ...buttons });
      if (ctx.callbackQuery) {
        await ctx.answerCbQuery();
      }
    }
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
const whitelistStatusText = user.whitelist_enabled ? 'ВКЛ 🟢 (используется)' : 'ВЫКЛ 🔴 (игнорируется)';

    // Получаем статистику по спискам
    const blacklistCount = await this.prisma.blacklist.count({
      where: { userId: user.id }
    });
    
    const whitelistCount = await this.prisma.whitelist.count({
      where: { userId: user.id }
    });

    // Определяем текстовые значения для новых полей
    const fillMarginText = user.fill_margin ? 'ВКЛ 🟢' : 'ВЫКЛ 🔴';
    const typeOpenPositionText = user.type_open_position === 1 ? 'GTC 🎯' : 'IOC ⚡';

    const profileText = `
👤 *Ваш профиль AutoMaker Spread Bot*

📱 *Telegram ID:* ${user.tg_id}
⚡ *Плечо:* ${user.leverage}x
📈 *Мин. спред:* ${user.min_spread}%
📉 *Макс. спред:* ${user.max_spread ? `${user.max_spread}%` : 'не установлен'}
💰 *Позиция:* $${user.value_in_position}
🏢 *MCAP:* $${user.mcap.toLocaleString()}
💧 *Ликвидность:* $${user.liquidity.toLocaleString()}

📊 *Объемы:*
*5м:* ${user.vol_5m ? `$${user.vol_5m.toLocaleString()}` : 'не установлен'}
*1ч:* ${user.vol_1h ? `$${user.vol_1h.toLocaleString()}` : 'не установлен'}
*24ч:* ${user.vol_24h ? `$${user.vol_24h.toLocaleString()}` : 'не установлен'}

*Макс. кол-во позиций:* ${user.max_count_positions}
*Процент проскальзывания:* ${user.max_diff ? `${user.max_diff.toLocaleString()}%` : 'не установлен'}
*Тейк профит от DEX цены:* ${user.take_profit ? `${user.take_profit.toLocaleString()}%` : 'не установлен'}
*Стоп-лосс:* ${user.stop_loss ? `${user.stop_loss.toLocaleString()}%` : 'не установлен'}

🔄 *Прокси:* ${user.proxy || 'не установлен'}

*💰 Доливка маржи:* ${fillMarginText}
*🎯 Тип открытия:* ${typeOpenPositionText}

📋 *Списки:*
🚫 *Черный список:* ${blacklistCount} символов
✅ *Белый список:* ${whitelistCount} символов
✅ *Режим белого списка:* ${whitelistStatusText}


*Обновлено:* ${user.updatedAt.toLocaleString('ru-RU')}
    `.trim();

    const buttons = Markup.inlineKeyboard([
      [Markup.button.callback('✏️ Редактировать настройки', 'edit_profile')],
      [Markup.button.callback('📋 Управление списками', 'manage_lists')],
      [Markup.button.callback('🏠 Главное меню', 'main_menu')]
    ]);

    await this.renderUiMessage(ctx, profileText, { ...buttons });
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery();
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

    const statusMessage = ctx.session.tempData?.statusMessage;
    ctx.session.tempData = undefined;
const whitelistStatusText = user.whitelist_enabled ? 'ВКЛ 🟢 (используется)' : 'ВЫКЛ 🔴 (игнорируется)';

const baseMessage = `
📋 *Управление списками*

• 🚫 Черный список: ${blacklistCount}
• ✅ Белый список: ${whitelistCount}
• ✅ Режим белого списка: ${whitelistStatusText}

Выберите, с каким списком работать:
`.trim();
    const msg = statusMessage ? `${statusMessage}\n\n${baseMessage}` : baseMessage;

    const kb = Markup.inlineKeyboard([
      [Markup.button.callback('✅ Действия с белым списком', 'whitelist_menu')],
      [Markup.button.callback('🚫 Действия с черным списком', 'blacklist_menu')],
      [Markup.button.callback('👤 Мой профиль', 'view_profile')],
      [Markup.button.callback('🏠 Главное меню', 'main_menu')],
    ]);

    await this.renderUiMessage(ctx, msg, { ...kb });
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery();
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
        
        // Для белого списка показываем дополнительные поля
        if (listType === 'whitelist') {
          const whitelistItem = item as any;
          message += `\n   📊 Мин. спред: ${whitelistItem.min_spread}%`;
          message += `\n   💰 Размер: $${whitelistItem.size_in_pos}`;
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

    const backButtonText = listType === 'blacklist' 
      ? '🔙 Назад к черному списку' 
      : '🔙 Назад к белому списку';
    const backButtonAction = listType === 'blacklist' 
      ? 'blacklist_menu' 
      : 'whitelist_menu';
    
    buttons.push([
      Markup.button.callback('➕ Добавить символ', `add_to_${listType}`),
      Markup.button.callback(backButtonText, backButtonAction)
    ]);

    const keyboard = Markup.inlineKeyboard(buttons);

    await this.renderUiMessage(ctx, message, { ...keyboard });
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery();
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

async handleBulkEditWhitelist(ctx: MyContext) {
  ctx.session.action = 'editing_whitelist_bulk';
  ctx.session.listType = 'whitelist';

  const msg = `
✏️ *Массовое изменение белого списка*

Введите *ДВА* значения через пробел:
\`МИН_СПРЕД РАЗМЕР_ПОЗИЦИИ\`

*Примеры:*
• \`4 50\` — всем токенам в белом списке поставить:
   • минимальный спред = 4%
   • размер позиции = $50

⚠️ *Важно:* изменения применятся *ко всем* токенам в вашем белом списке.
`.trim();

  const buttons = Markup.inlineKeyboard([
    [Markup.button.callback('❌ Отмена', 'whitelist_menu')]
  ]);

  await this.renderUiMessage(ctx, msg, { ...buttons });
  if (ctx.callbackQuery) {
    await ctx.answerCbQuery();
  }
}


private async showAddSymbolPrompt(ctx: MyContext) {
  const listType = ctx.session.listType;
  const listName = listType === 'blacklist' ? 'черный список' : 'белый список';
  const listIcon = listType === 'blacklist' ? '🚫' : '✅';

  const statusMessage = ctx.session.tempData?.statusMessage;
  
  let baseMessage: string;
  
  if (listType === 'whitelist') {
    baseMessage = `
${listIcon} *Добавление символа в ${listName}*

Введите данные в формате:
\`СИМВОЛ [Минимальный_спред](опционально) [Размер_позиции](опционально)\`

*Примеры:*
• \`BTC 4 50\` - Токен BTC откроется при спреде более 4% на сумму равную 50$
• \`BTC\` - Токен BTC откроется с базовыми настройками

*Поля:*
• *СИМВОЛ* - обязательный (BTC, ETH, SOL...)
• *Минимальный_спред* - необязательный (4,5,6)
• *Размер_позиции* - необязательный (5,50,10000)
    `.trim();
  } else {
    baseMessage = `
${listIcon} *Добавление символа в ${listName}*

Введите символ:
\`СИМВОЛ\`

*Пример:*
• \`BTC\` - Токен BTC будет добавлен в черный список
    `.trim();
  }
  
  const message = statusMessage ? `${statusMessage}\n\n${baseMessage}` : baseMessage;
  ctx.session.tempData = undefined;

  const cancelAction = listType === 'blacklist' ? 'blacklist_menu' : 'whitelist_menu';
  const buttons = Markup.inlineKeyboard([
    [Markup.button.callback('❌ Отмена', cancelAction)]
  ]);

  await this.renderUiMessage(ctx, message, { ...buttons });
  if (ctx.callbackQuery) {
    await ctx.answerCbQuery();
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
const typeOpenPositionText = user.type_open_position === 1 ? 'GTC 🎯' : 'IOC ⚡';
const whitelistUsageText = user.whitelist_enabled ? 'ВКЛ 🟢' : 'ВЫКЛ 🔴';


    const statusMessage = ctx.session.tempData?.statusMessage;
    ctx.session.tempData = undefined;

    const buttons = Markup.inlineKeyboard([
  [
    Markup.button.callback('⚡ Плечо', 'edit_leverage'),
    Markup.button.callback('💰 Размер позиции', 'edit_value_in_position'),
  ],
  [
    Markup.button.callback('📊 Мин/Макс спред', 'edit_spreads'),
    Markup.button.callback('📊 Объемы', 'edit_volumes'),
  ],
  [
    Markup.button.callback('🏢 MCAP', 'edit_mcap'),
    Markup.button.callback('💧 Ликвидность', 'edit_liquidity'),
  ],
  [
    Markup.button.callback('🔄 Макс. кол-во позиций', 'edit_max_count_positions'),
    Markup.button.callback('🔄 Процент проскальзывания', 'edit_max_diff'),
  ],
  [
    Markup.button.callback('🔄 Стоп-лосс', 'edit_stop_loss'),
    Markup.button.callback('🔄 Тейк профит от DEX цены', 'edit_take_profit'),
  ],
  [
    Markup.button.callback('🔄 Прокси', 'edit_proxy'),
  ],
  [
    Markup.button.callback(`💰 Доливка маржи: ${fillMarginText}`, 'toggle_fill_margin'),
  ],
  [
    Markup.button.callback(`🎯 Тип открытия: ${typeOpenPositionText}`, 'edit_type_open_position'),
  ],
  [
    Markup.button.callback(`✅ Белый список: ${whitelistUsageText}`, 'toggle_whitelist_usage'),
  ],
  [
    Markup.button.callback('📋 Управление списками', 'manage_lists'),
  ],
  [Markup.button.callback('👤 Мой профиль', 'view_profile')],
  [Markup.button.callback('🏠 Главное меню', 'main_menu')],
]);


    const baseMessage = '⚙️ *Редактирование настроек*\n\nВыберите параметр для изменения:';
    const message = statusMessage ? `${statusMessage}\n\n${baseMessage}` : baseMessage;

    await this.renderUiMessage(ctx, message, { ...buttons });
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery();
    }
  } catch (error) {
    this.logger.error('Error loading user for edit profile:', error);
    await ctx.reply('❌ Ошибка при загрузке профиля');
  }
}

  async handleEditSpreads(ctx: MyContext) {
    const message = '📊 *Редактирование спредов*\n\nВыберите параметр для изменения:';
    const buttons = Markup.inlineKeyboard([
      [
        Markup.button.callback('📈 Мин. спред', 'edit_min_spread'),
        Markup.button.callback('📉 Макс. спред', 'edit_max_spread'),
      ],
      [Markup.button.callback('🔙 Назад к настройкам', 'edit_profile')],
    ]);

    await this.renderUiMessage(ctx, message, { parse_mode: 'Markdown' as const, ...buttons });
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery();
    }
  }
async handleToggleWhitelistUsage(ctx: MyContext) {
  const tgId = ctx.from?.id.toString();
  if (!tgId) {
    await ctx.reply('❌ Не удалось определить ваш Telegram ID');
    return;
  }

  try {
    const user = await this.usersService.findByTgId(tgId);

    const newValue = !user.whitelist_enabled;

    await this.usersService.update(user.id, { whitelist_enabled: newValue });

    const statusText = newValue ? 'ВКЛ 🟢' : 'ВЫКЛ 🔴';
    await ctx.answerCbQuery?.(`✅ Белый список: ${statusText}`);

    // Обновляем экран настроек
    await this.handleEditProfile(ctx);
  } catch (error) {
    this.logger.error('Error toggling whitelist usage:', error);
    await ctx.answerCbQuery?.('❌ Ошибка при изменении настройки');
  }
}

  async handleEditVolumes(ctx: MyContext) {
    const message = '📊 *Редактирование объемов*\n\nВыберите параметр для изменения:';
    const buttons = Markup.inlineKeyboard([
      [
        Markup.button.callback('📊 Объем 5м', 'edit_vol_5m'),
      ],
      [
        Markup.button.callback('📊 Объем 1ч', 'edit_vol_1h'),
      ],
      [
        Markup.button.callback('📊 Объем 24ч', 'edit_vol_24h'),
      ],
      [Markup.button.callback('🔙 Назад к настройкам', 'edit_profile')],
    ]);

    await this.renderUiMessage(ctx, message, { parse_mode: 'Markdown' as const, ...buttons });
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery();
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
  if (field === 'fill_margin' || field === 'type_open_position' || field === 'spreads' || field === 'volumes') {
    return; // Эти поля обрабатываются отдельными обработчиками
  }
  
  // Очищаем старые сообщения
  await this.cleanupOldMessages(ctx);
  
  ctx.session.action = `editing_${field}`;
  
  const message = this.buildFieldPrompt(field);

  ctx.session.tempData = {
    ...(ctx.session.tempData ?? {}),
    fieldPrompt: message,
  };

  // Определяем, в какое меню возвращаться при отмене
  let cancelAction = 'edit_profile';
  if (field === 'min_spread' || field === 'max_spread') {
    cancelAction = 'edit_spreads';
  } else if (field === 'vol_5m' || field === 'vol_1h' || field === 'vol_24h') {
    cancelAction = 'edit_volumes';
  }

  const buttons = Markup.inlineKeyboard([
    [Markup.button.callback('❌ Отмена', cancelAction)]
  ]);

  await this.renderUiMessage(ctx, message, { ...buttons });
  if (ctx.callbackQuery) {
    await ctx.answerCbQuery();
  }
}

// In TelegramUIService - improve handleStatus method:
async handleStatus(ctx: MyContext) {
  const tgId = ctx.from?.id.toString();
  
  if (!tgId) {
    await this.showError(ctx, '❌ Не удалось определить ваш Telegram ID');
    return;
  }

  try {
    const user = await this.usersService.findByTgId(tgId);
    
    // If user is active and trying to disable - just disable
    if (user.active) {
      await this.usersService.update(user.id, { active: false });
      await ctx.answerCbQuery?.('✅ Бот выключен');
      
      ctx.session.tempData = { statusMessage: '✅ Бот выключен' };
      await this.showMainMenu(ctx);
      return;
    }
    
    // If user is inactive and trying to enable - check webkey
    if (!user.webkey || user.webkey.trim() === '') {
      await this.promptWebkeyUpdate(ctx, '⚠️ *web_key не установлен*');
      return;
    }

    // Validate webkey before activation
    await ctx.answerCbQuery?.('🔄 Проверяю web_key...');
    
    try {
      const userInfo = await this.mexcService.getInfoUser(user.webkey, user.proxy);
      
      if (userInfo?.code === 0 || userInfo?.data) {
        // Webkey is valid, activate bot
        await this.usersService.update(user.id, { active: true });
        
        await ctx.answerCbQuery?.('✅ Бот включен');
        ctx.session.tempData = { statusMessage: '✅ web_key успешно проверен! Бот запущен.' };
        await this.showMainMenu(ctx);
      } else {
        throw new Error('Invalid API response');
      }
    } catch (apiError) {
      this.logger.error('Webkey validation failed:', apiError);
      
      // Deactivate bot and prompt for new webkey
      await this.usersService.update(user.id, { active: false });
      
      await this.promptWebkeyUpdate(
        ctx, 
        '❌ *web_key не прошел проверку*\n\nПожалуйста, введите новый web_key:'
      );
    }
    
  } catch (error) {
    this.logger.error('Error handling status:', error);
    await this.showError(ctx, '❌ Ошибка при обработке запроса');
  }
}

private async showError(ctx: MyContext, message: string) {
  if (ctx.callbackQuery) {
    await ctx.answerCbQuery(message, { show_alert: true });
  } else {
    await this.renderSafeMessage(ctx, message);
  }
}

  private async handleStartWebkeyUpdate(ctx: MyContext) {
    await this.promptWebkeyUpdate(ctx);
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery();
    }
  }

async handleTextInput(ctx: MyContext) {
    // Обработка добавления в списки

    
  



  if (!('text' in ctx.message)) {
    return;
  }

  const messageText = ctx.message.text;

    // Импорт белого списка из JSON
  if (ctx.session.action === 'import_whitelist_json') {
    try {
      const tgId = ctx.from?.id.toString();
      if (!tgId) {
        await this.renderUiMessage(ctx, '❌ Не удалось определить ваш Telegram ID');
        return;
      }

      const user = await this.usersService.findByTgId(tgId);

      let parsed: any;
      try {
        parsed = JSON.parse(messageText);
      } catch (e) {
        throw new Error('Не удалось разобрать JSON. Проверьте формат.');
      }

      if (!Array.isArray(parsed)) {
        throw new Error('Ожидается JSON-массив объектов, например: [ { "symbol": "BTC", ... } ]');
      }

      const defaultMinSpread = user.min_spread;
      const defaultSizeInPos = user.value_in_position;

      let created = 0;
      let updated = 0;

      for (const rawItem of parsed) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        if (!rawItem.symbol) continue;

        const symbol = String(rawItem.symbol).toUpperCase().trim();
        if (!symbol) continue;

        // min_spread и size_in_pos — Int в твоей схеме, аккуратно приводим
        let min_spread = defaultMinSpread;
        if (rawItem.min_spread !== undefined) {
          const n = Number(rawItem.min_spread);
          if (!Number.isFinite(n) || n < 0) {
            throw new Error(`Некорректный min_spread для ${symbol}`);
          }
          min_spread = Math.round(n);
        }

        let size_in_pos = defaultSizeInPos;
        if (rawItem.size_in_pos !== undefined) {
          const n = Number(rawItem.size_in_pos);
          if (!Number.isFinite(n) || n <= 0) {
            throw new Error(`Некорректный size_in_pos для ${symbol}`);
          }
          size_in_pos = Math.round(n);
        }

        // upsert по (userId, symbol)
        const existing = await this.prisma.whitelist.findFirst({
          where: { userId: user.id, symbol },
        });

        if (existing) {
          await this.prisma.whitelist.update({
            where: { id: existing.id },
            data: { min_spread, size_in_pos },
          });
          updated++;
        } else {
          await this.prisma.whitelist.create({
            data: {
              userId: user.id,
              symbol,
              min_spread,
              size_in_pos,
            },
          });
          created++;
        }
      }

      ctx.session.action = undefined;
      ctx.session.listType = undefined;

      ctx.session.tempData = {
        statusMessage: `✅ Импорт завершён.\nСоздано: ${created}\nОбновлено: ${updated}`,
      };

      await this.handleManageLists(ctx);
    } catch (error) {
      this.logger.error('Error importing whitelist JSON:', error);

      const msg = `❌ Ошибка при импорте: ${
        error instanceof Error ? error.message : 'проверьте JSON и попробуйте снова.'
      }`;

      const buttons = Markup.inlineKeyboard([
        [Markup.button.callback('❌ Отмена', 'whitelist_menu')],
      ]);

      await this.renderUiMessage(ctx, msg, { ...buttons });
    }

    return;
  }



  if (ctx.session.action === 'editing_whitelist_bulk') {
    try {
      const tgId = ctx.from?.id.toString();
      if (!tgId) {
        await this.renderUiMessage(ctx, '❌ Не удалось определить ваш Telegram ID');
        return;
      }

      const user = await this.usersService.findByTgId(tgId);

      const parts = messageText.trim().split(/\s+/);
      if (parts.length < 2) {
        throw new Error('Нужно ввести два числа: МИН_СПРЕД и РАЗМЕР_ПОЗИЦИИ, например: 4 50');
      }

      const newMinSpread = this.parseFloat(parts[0]);      // % (может быть 0.5, 4 и т.п.)
      const newSizeInPos = this.parseNumber(parts[1], 1);  // $ (минимум 1)

      const result = await this.prisma.whitelist.updateMany({
        where: { userId: user.id },
        data: {
          min_spread: newMinSpread,
          size_in_pos: newSizeInPos,
        },
      });

      ctx.session.action = undefined;
      ctx.session.listType = undefined;

      const updatedCount = result?.count ?? 0;

      ctx.session.tempData = {
        statusMessage: `✅ Массовое обновление выполнено.\nОбновлено записей: ${updatedCount}.\n\nНовые значения:\n• Мин. спред: ${newMinSpread}%\n• Размер позиции: $${newSizeInPos}`,
      };

      await this.handleManageLists(ctx);
    } catch (error) {
      this.logger.error('Error bulk editing whitelist:', error);

      const errorText = `❌ Ошибка: ${
        error instanceof Error ? error.message : 'проверьте введенные данные и попробуйте снова.'
      }\n\nВведите два значения через пробел, например: \`4 50\``;

      const buttons = Markup.inlineKeyboard([
        [Markup.button.callback('❌ Отмена', 'whitelist_menu')]
      ]);

      await this.renderUiMessage(ctx, errorText, { ...buttons });
    }

    return;
  }

  if (ctx.session.action?.startsWith('adding_')) {
    await this.handleAddSymbolInput(ctx, messageText);
    return;
  }
  // Удаляем сообщение пользователя
  try {
    await ctx.deleteMessage(ctx.message.message_id);
  } catch (error) {
    this.logger.warn('Failed to delete user message:', error);
  }

  // Обработка установки webkey
  if (ctx.session.action === 'setting_webkey') {
    if (messageText === '❌ Отмена' || messageText === '🔙 Назад') {
      // Удаляем сообщение с формой ввода
      if (ctx.session.uiMessageId) {
        try {
          await ctx.deleteMessage(ctx.session.uiMessageId);
        } catch (error) {
          this.logger.warn('Failed to delete webkey prompt message:', error);
        }
        ctx.session.uiMessageId = undefined;
      }
      
      ctx.session.action = undefined;
      ctx.session.tempData = { statusMessage: '❌ Ввод webkey отменен' };
      await this.showMainMenu(ctx);
      return;
    }

    const tgId = ctx.from?.id.toString();
    if (!tgId) {
      await this.renderUiMessage(ctx, '❌ Не удалось определить ваш Telegram ID');
      return;
    }

    try {
      const user = await this.usersService.findByTgId(tgId);
      const webkey = messageText.trim();

      if (!webkey || webkey.length < 10) {
        // Обновляем существующее сообщение с ошибкой
        const errorMessage = `
❌ Webkey слишком короткий. Пожалуйста, введите корректный web_key:

\`${webkey}\`
        `.trim();

        const buttons = Markup.inlineKeyboard([
          [Markup.button.callback('🔙 Назад', 'main_menu')],
        ]);

        if (ctx.session.uiMessageId) {
          try {
            await ctx.telegram.editMessageText(
              ctx.chat?.id,
              ctx.session.uiMessageId,
              undefined,
              errorMessage,
              {
                parse_mode: 'Markdown' as const,
                link_preview_options: { is_disabled: true },
                ...buttons
              }
            );
          } catch (error) {
            this.logger.warn('Failed to edit webkey prompt message:', error);
          }
        }
        return;
      }

      // Обновляем сообщение с индикатором загрузки
      const loadingMessage = '🔄 Проверяю webkey...';
      if (ctx.session.uiMessageId) {
        try {
          await ctx.telegram.editMessageText(
            ctx.chat?.id,
            ctx.session.uiMessageId,
            undefined,
            loadingMessage,
            {
              parse_mode: 'Markdown' as const,
              link_preview_options: { is_disabled: true },
            }
          );
        } catch (error) {
          this.logger.warn('Failed to edit webkey prompt message:', error);
        }
      }

      try {
        const userInfo = await this.mexcService.getInfoUser(webkey, user.proxy);
        if (userInfo && userInfo.code === 0) {
          await this.usersService.update(user.id, { webkey, active: true });
          this.positionWsConsumer.invalidateWebkeyCache(user.id);

          // Удаляем сообщение с формой ввода
          if (ctx.session.uiMessageId) {
            try {
              await ctx.deleteMessage(ctx.session.uiMessageId);
            } catch (error) {
              this.logger.warn('Failed to delete webkey prompt message:', error);
            }
            ctx.session.uiMessageId = undefined;
          }

          ctx.session.action = undefined;
          ctx.session.tempData = {
            statusMessage: '✅ Webkey успешно установлен и проверен! Бот готов к работе.',
          };
          await this.showMainMenu(ctx);
        } else {
          throw new Error('Неверный webkey');
        }
      } catch (error) {
        this.logger.error(`Ошибка при проверке webkey:`, error);
        
        // Обновляем сообщение с ошибкой
        const errorMessage = `
❌ Webkey не прошел проверку. Попробуйте снова:

\`${webkey}\`
        `.trim();

        const buttons = Markup.inlineKeyboard([
          [Markup.button.callback('🔙 Назад', 'main_menu')],
        ]);

        if (ctx.session.uiMessageId) {
          try {
            await ctx.telegram.editMessageText(
              ctx.chat?.id,
              ctx.session.uiMessageId,
              undefined,
              errorMessage,
              {
                parse_mode: 'Markdown' as const,
                link_preview_options: { is_disabled: true },
                ...buttons
              }
            );
          } catch (error) {
            this.logger.warn('Failed to edit webkey prompt message:', error);
          }
        }
      }

      return;
    } catch (error) {
      this.logger.error(`Error setting webkey:`, error);
      
      const errorMessage = `
❌ Ошибка при обработке запроса. Пожалуйста, введите webkey снова:

\`${messageText}\`
      `.trim();

      const buttons = Markup.inlineKeyboard([
        [Markup.button.callback('🔙 Назад', 'main_menu')],
      ]);

      if (ctx.session.uiMessageId) {
        try {
          await ctx.telegram.editMessageText(
            ctx.chat?.id,
            ctx.session.uiMessageId,
            undefined,
            errorMessage,
            {
              parse_mode: 'Markdown' as const,
              link_preview_options: { is_disabled: true },
              ...buttons
            }
          );
        } catch (error) {
          this.logger.warn('Failed to edit webkey prompt message:', error);
        }
      }
      return;
    }
  }

  // Обработка добавления в списки
  if (ctx.session.action?.startsWith('adding_')) {
    await this.handleAddSymbolInput(ctx, messageText);
    return;
  }

  // Обработка ввода данных для редактирования настроек
  if (ctx.session.action?.startsWith('editing_')) {
    const field = ctx.session.action.replace('editing_', '');
    
    try {
      const tgId = ctx.from?.id.toString();
      if (!tgId) {
        await this.renderUiMessage(ctx, '❌ Не удалось определить ваш Telegram ID');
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
      ctx.session.tempData = { statusMessage: '✅ Настройка успешно обновлена!' };
      
      // Определяем, в какое меню возвращаться
      if (field === 'min_spread' || field === 'max_spread') {
        await this.handleEditSpreads(ctx);
      } else if (field === 'vol_5m' || field === 'vol_1h' || field === 'vol_24h') {
        await this.handleEditVolumes(ctx);
      } else {
        await this.handleEditProfile(ctx);
      }
      
    } catch (error) {
      this.logger.error(`Error updating user field ${field}:`, error);
      const prompt = ctx.session.tempData?.fieldPrompt ?? this.buildFieldPrompt(field);
      ctx.session.tempData = {
        ...(ctx.session.tempData ?? {}),
        fieldPrompt: prompt,
      };
      
      // Определяем, в какое меню возвращаться при отмене
      let cancelAction = 'edit_profile';
      if (field === 'min_spread' || field === 'max_spread') {
        cancelAction = 'edit_spreads';
      } else if (field === 'vol_5m' || field === 'vol_1h' || field === 'vol_24h') {
        cancelAction = 'edit_volumes';
      }
      
      const buttons = Markup.inlineKeyboard([
        [Markup.button.callback('❌ Отмена', cancelAction)]
      ]);
      const message = `❌ Ошибка: ${
        error instanceof Error ? error.message : 'проверьте введенные данные и попробуйте снова.'
      }\n\n${prompt}`;
      await this.renderUiMessage(ctx, message, { ...buttons });
    }
    return;
  }

  // Обработка обычных сообщений (когда нет активного действия)
  if (!ctx.session.action) {
    // Удаляем сообщение пользователя для обычных команд тоже
    try {
      await ctx.deleteMessage(ctx.message.message_id);
    } catch (error) {
      this.logger.warn('Failed to delete user message:', error);
    }

    if (messageText === '👤 Мой профиль') {
      await this.handleViewProfile(ctx);
    } else if (messageText === '⚙️ Настройки') {
      await this.handleEditProfile(ctx);
    } else if (messageText === '📋 Управление списками') {
      await this.handleManageLists(ctx);
    } else if (messageText === '🏠 Главное меню') {
      await this.showMainMenu(ctx);
      await this.ensureMainReplyKeyboard(ctx);
    } else if (messageText === '💼 Баланс + позиции') {
      await this.handleBalancePositions(ctx);
    } else {
      // Если получено неизвестное сообщение, показываем главное меню
      await this.showMainMenu(ctx);
    }
    return;
  }
}

private async handleAddSymbolInput(ctx: MyContext, messageText: string) {
  // Удаляем сообщение пользователя
  try {
    await ctx.deleteMessage(ctx.message.message_id);
  } catch (error) {
    this.logger.warn('Failed to delete user message in handleAddSymbolInput:', error);
  }

  try {
    const tgId = ctx.from?.id.toString();
    if (!tgId) {
      await this.renderUiMessage(ctx, '❌ Не удалось определить ваш Telegram ID');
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

    // Проверяем, существует ли уже такая запись
    let existing: any;
    if (listType === 'blacklist') {
      existing = await this.prisma.blacklist.findFirst({
        where: {
          userId: user.id,
          symbol: symbol,
        }
      });
    } else {
      existing = await this.prisma.whitelist.findFirst({
        where: {
          userId: user.id,
          symbol: symbol,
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
        }
      });
    } else {
      // Для белого списка парсим дополнительные параметры
      let minSpread = user.min_spread; // значение по умолчанию
      let sizeInPos = user.value_in_position; // значение по умолчанию

      if (parts.length >= 2) {
        const parsedMinSpread = this.parseNumber(parts[1], 1, 100);
        if (parsedMinSpread) minSpread = parsedMinSpread;
      }

      if (parts.length >= 3) {
        const parsedSizeInPos = this.parseNumber(parts[2], 1, 100000);
        if (parsedSizeInPos) sizeInPos = parsedSizeInPos;
      }

      await this.prisma.whitelist.create({
        data: {
          userId: user.id,
          symbol: symbol,
          min_spread: minSpread,
          size_in_pos: sizeInPos,
        }
      });
    }

    ctx.session.action = undefined;
    ctx.session.listType = undefined;

    const listName = listType === 'blacklist' ? 'черный список' : 'белый список';
    let successMessage = `✅ Символ ${symbol} успешно добавлен в ${listName}!`;
    
    // Для белого списка добавляем информацию о настройках
    if (listType === 'whitelist') {
      const parts = messageText.trim().split(/\s+/);
      let settingsInfo = '';
      
      if (parts.length >= 2) {
        settingsInfo += `\n• Мин. спред: ${parts[1]}%`;
      }
      if (parts.length >= 3) {
        settingsInfo += `\n• Размер позиции: $${parts[2]}`;
      }
      
      if (settingsInfo) {
        successMessage += `\n\nНастройки:${settingsInfo}`;
      } else {
        successMessage += `\n\nИспользуются базовые настройки:\n• Мин. спред: 4%\n• Размер позиции: $5`;
      }
    }

    ctx.session.tempData = { statusMessage: successMessage };

    // Возвращаемся к управлению списками
    await this.handleManageLists(ctx);
    
  } catch (error) {
    this.logger.error(`Error adding symbol to list:`, error);
    ctx.session.tempData = {
      ...(ctx.session.tempData ?? {}),
      statusMessage: `❌ Ошибка при добавлении: ${
        error instanceof Error ? error.message : 'попробуйте снова'
      }`,
    };
    await this.showAddSymbolPrompt(ctx);
  }
}

  async handleCancel(ctx: MyContext) {
    ctx.session.action = undefined;
    ctx.session.listType = undefined;
    ctx.session.tempData = undefined;
    await this.handleEditProfile(ctx);
  }

  async handleUpdateStats(ctx: MyContext) {
    await ctx.answerCbQuery('🔄 Обновление данных...');
    await this.handleViewProfile(ctx);
  }

private async renderUiMessage(ctx: MyContext, text: string, extra: Record<string, any> = {}) {
  const chatId = ctx.chat?.id;
  if (!chatId) {
    this.logger.warn('renderUiMessage: chat id not found');
    return;
  }

  const options = {
    parse_mode: 'Markdown' as const,
    link_preview_options: { is_disabled: true },
    ...extra,
  };

  // Если это callback query и есть сообщение для редактирования
  if (ctx.callbackQuery && 'message' in ctx.callbackQuery) {
    const messageId = ctx.callbackQuery.message.message_id;
    try {
      await ctx.telegram.editMessageText(
        chatId,
        messageId,
        undefined,
        text,
        options,
      );
      // Сохраняем ID сообщения для будущих обновлений
      ctx.session.uiMessageId = messageId;
      return;
    } catch (error) {
      this.logger.warn(
        'renderUiMessage: failed to edit message, sending new one',
        error instanceof Error ? error.message : error,
      );
      // Если редактирование не удалось, удаляем старое сообщение и отправляем новое
      try {
        await ctx.deleteMessage(messageId);
      } catch (deleteError) {
        this.logger.warn('renderUiMessage: failed to delete old message', deleteError);
      }
    }
  }

  // Если есть сохраненное ID сообщения UI, пытаемся его отредактировать
  if (ctx.session.uiMessageId) {
    try {
      await ctx.telegram.editMessageText(
        chatId,
        ctx.session.uiMessageId,
        undefined,
        text,
        options,
      );
      return;
    } catch (error) {
      this.logger.warn(
        'renderUiMessage: failed to edit saved UI message, sending new one',
        error instanceof Error ? error.message : error,
      );
      // Если не удалось отредактировать, сбрасываем ID и отправляем новое
      ctx.session.uiMessageId = undefined;
    }
  }

  // Отправляем новое сообщение
  try {
    const sent = await ctx.reply(text, options);
    ctx.session.uiMessageId = sent.message_id;
  } catch (error) {
    this.logger.error('renderUiMessage: failed to send new message', error);
    
    // Пробуем отправить без Markdown как запасной вариант
    try {
      const sent = await ctx.reply(this.removeMarkdown(text), {
        link_preview_options: { is_disabled: true },
        ...extra
      });
      ctx.session.uiMessageId = sent.message_id;
    } catch (fallbackError) {
      this.logger.error('renderUiMessage: failed to send fallback message', fallbackError);
    }
  }
}

private async cleanupOldMessages(ctx: MyContext) {
  const chatId = ctx.chat?.id;
  if (!chatId) return;

  // Очищаем сессию от старых данных
  ctx.session.uiMessageId = undefined;
  ctx.session.tempData = undefined;
}

private async ensureMainReplyKeyboard(ctx: MyContext) {
  if (ctx.session.hasReplyKeyboard) return;
  const kb = Markup.keyboard([['🏠 Главное меню']]).resize();
  await ctx.reply('⌨️', kb);
  ctx.session.hasReplyKeyboard = true;
}

  private formatUsd(n?: number) {
    if (typeof n !== 'number' || isNaN(n)) return '-';
    return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  }

  private formatPct(n?: number) {
    if (typeof n !== 'number' || isNaN(n)) return '-';
    return `${n.toFixed(2)}%`;
  }

async handleBalancePositions(ctx: MyContext) {
  const tgId = ctx.from?.id?.toString();
  if (!tgId) {
    await ctx.reply('❌ Не удалось определить ваш Telegram ID');
    return;
  }

  try {
    const user = await this.usersService.findByTgId(tgId);
    if (!user.webkey || !user.proxy) {
      const errorMessage = '❌ web_key или прокси не настроены. Перейдите в настройки и укажите их.';
      const errorKb = Markup.inlineKeyboard([
        [Markup.button.callback('⚙️ Настройки', 'edit_profile')],
        [Markup.button.callback('🏠 Главное меню', 'main_menu')],
      ]);

      if (ctx.callbackQuery && 'message' in ctx.callbackQuery) {
        try {
          await ctx.editMessageText(errorMessage, {
            parse_mode: 'Markdown' as const,
            ...errorKb
          });
        } catch (editError) {
          await ctx.reply(errorMessage, errorKb);
        }
      } else {
        await this.renderUiMessage(ctx, errorMessage, { ...errorKb });
      }
      return;
    }

    // Показываем сообщение о загрузке
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery('🔄 Получаю баланс и открытые позиции...');
    }

    const isUpdate = ctx.callbackQuery && 
                    'data' in ctx.callbackQuery && 
                    ctx.callbackQuery.data === 'refresh_balance_positions';

    if (!isUpdate) {
      await this.renderUiMessage(ctx, '🔄 Получаю баланс и открытые позиции...');
    }

    const [info, positions] = await Promise.all([
      this.mexcService.getInfoUser(user.webkey, user.proxy),
      this.mexcService.getOpenPositions(user.webkey, user.proxy),
    ]);

    if (!info) {
      throw new Error('Не удалось получить информацию о балансе');
    }

    const infoData = (info && (info as any).data !== undefined) ? (info as any).data : info;
    const posData = (positions && (positions as any).data !== undefined) ? (positions as any).data : positions;

    const available = Number(
      (infoData as any)?.availableBalance ??
      (infoData as any)?.available_margin ??
      (infoData as any)?.available ??
      0
    );
    const equity = Number(
      (infoData as any)?.equity ??
      (infoData as any)?.marginBalance ??
      (infoData as any)?.walletBalance ??
      0
    );
    const upnl = Number(
      (infoData as any)?.unrealizedPNL ??
      (infoData as any)?.unrealized_profit ??
      (infoData as any)?.u_pnl ??
      0
    );

    const items: any[] =
      Array.isArray(posData) ? posData :
      Array.isArray((posData as any)?.positions) ? (posData as any).positions :
      Array.isArray((posData as any)?.list) ? (posData as any).list :
      Array.isArray((posData as any)?.data) ? (posData as any).data : [];

    const lines: string[] = [];
    
    lines.push('💼 *Баланс и позиции*');
    lines.push('');
    lines.push(`• Доступно: ${this.formatUsd(available)}`);
    lines.push('');
    lines.push('📂 *Открытые позиции:*');

    if (!items.length) {
      lines.push('— нет открытых позиций');
      lines.push('');
    } else {
      // Получаем текущие цены для всех символов
      const symbols = items.map(it => (it as any)?.symbol).filter(Boolean);
      const pricePromises = symbols.map(symbol => 
        this.mexcService.getCurrentPrice(symbol, user.proxy).catch(error => {
          this.logger.warn(`Не удалось получить цену для ${symbol}:`, error);
          return null;
        })
      );

      const prices = await Promise.all(pricePromises);
      const priceMap = new Map();
      
      symbols.forEach((symbol, index) => {
        if (prices[index] && prices[index].price) {
          priceMap.set(symbol, Number(prices[index].price));
        }
      });

      for (const it of items.slice(0, 15)) {
        const symbol = String((it as any)?.symbol ?? (it as any)?.currency ?? '-').replace('_USDT', '');
        const positionType = Number((it as any)?.positionType ?? 1);
        const side = positionType === 1 ? 'LONG' : 'SHORT';
        
        // Используем правильные поля из данных MEXC
        const holdVol = Number((it as any)?.holdVol ?? 0);
        const frozenVol = Number((it as any)?.frozenVol ?? 0);
        const totalVol = holdVol + frozenVol;
        const openAvgPrice = Number((it as any)?.openAvgPrice ?? (it as any)?.holdAvgPrice ?? 0);
        const leverage = Number((it as any)?.leverage ?? 1);
        const liquidatePrice = Number((it as any)?.liquidatePrice ?? 0);
        const oim = Number((it as any)?.oim ?? 0); // Initial Margin

        // Получаем текущую цену
        const currentPrice = priceMap.get((it as any)?.symbol) || 0;

        // Рассчитываем PnL правильно
        let unrealizedPNL = 0;
        let unrealizedPNLPercent = 0;

        if (openAvgPrice > 0 && currentPrice > 0 && totalVol > 0) {
          if (side === 'LONG') {
            unrealizedPNL = totalVol * (currentPrice - openAvgPrice);
            unrealizedPNLPercent = ((currentPrice - openAvgPrice) / openAvgPrice) * 100;
          } else { // SHORT
            unrealizedPNL = totalVol * (openAvgPrice - currentPrice);
            unrealizedPNLPercent = ((openAvgPrice - currentPrice) / openAvgPrice) * 100;
          }
        }

        // Форматируем значения
        const formattedVol = totalVol > 0 ? totalVol.toString() : '0';
        const formattedEntry = openAvgPrice > 0 ? openAvgPrice.toFixed(5) : '-';
        const formattedCurrentPrice = currentPrice > 0 ? currentPrice.toFixed(5) : '-';
        const formattedLeverage = leverage > 1 ? `${leverage}x` : '1x';
        const formattedPnL = this.formatUsd(unrealizedPNL);
        const formattedPnLPercent = unrealizedPNLPercent !== 0 ? 
          `${Math.abs(unrealizedPNLPercent).toFixed(2)}%` : '0%';
        const formattedLiquidatePrice = liquidatePrice > 0 ? liquidatePrice.toFixed(5) : '-';
        const formattedMargin = oim > 0 ? this.formatUsd(oim) : '-';

        // Определяем знак для PnL
        const pnlSign = unrealizedPNL >= 0 ? '+' : '-';
        const pnlPercentSign = unrealizedPNLPercent >= 0 ? '+' : '-';

        lines.push(
          `• *${symbol}* ${side}`
        );
        
        if (totalVol > 0) {
          lines.push(`  Объем: ${formattedVol}`);
        }
        
        if (openAvgPrice > 0) {
          lines.push(`  Вход: ${formattedEntry}`);
        }
        
        if (currentPrice > 0) {
          lines.push(`  Тек. цена: ${formattedCurrentPrice}`);
        }
        
        lines.push(`  Плечо: ${formattedLeverage}`);
        
        if (formattedMargin !== '-') {
          lines.push(`  Маржа: ${formattedMargin}`);
        }
        
        lines.push(`  PnL: ${pnlSign}${this.formatUsd(Math.abs(unrealizedPNL))} (${pnlPercentSign}${formattedPnLPercent})`);
        
        if (liquidatePrice > 0) {
          lines.push(`  Ликвидация: ${formattedLiquidatePrice}`);
        }
        
        lines.push(''); // Пустая строка между позициями
      }
      
      if (items.length > 15) {
        lines.push(`… и ещё ${items.length - 15} позиций`);
      }
    }

    // Добавляем время обновления
    const now = new Date();
    lines.push(`🕐 *Обновлено:* ${now.toLocaleString('ru-RU')}`);

    const kb = Markup.inlineKeyboard([
      [Markup.button.callback('🔄 Обновить', 'refresh_balance_positions')],
      [Markup.button.callback('🏠 Главное меню', 'main_menu')],
    ]);

    const messageText = lines.join('\n');

    // Для callback query используем прямое редактирование сообщения
    if (ctx.callbackQuery && 'message' in ctx.callbackQuery) {
      try {
        await ctx.editMessageText(messageText, {
          parse_mode: 'Markdown' as const,
          ...kb
        });
      } catch (error) {
        this.logger.warn('Failed to edit message, sending new one:', error);
        // При ошибке пробуем отправить без Markdown
        try {
          await ctx.editMessageText(this.removeMarkdown(messageText), {
            ...kb
          });
        } catch (secondError) {
          // Если и это не помогло, отправляем новое сообщение
          await this.renderUiMessage(ctx, messageText, { ...kb });
        }
      }
    } else {
      // Для обычного вызова используем renderUiMessage
      await this.renderUiMessage(ctx, messageText, { ...kb });
    }
    
  } catch (error) {
    this.logger.error('Error in handleBalancePositions:', error);
    
    const errorMessage = `❌ Ошибка при получении данных: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`;
    const errorKb = Markup.inlineKeyboard([
      [Markup.button.callback('🔄 Попробовать снова', 'refresh_balance_positions')],
      [Markup.button.callback('🏠 Главное меню', 'main_menu')],
    ]);

    // Для callback query редактируем сообщение с ошибкой
    if (ctx.callbackQuery && 'message' in ctx.callbackQuery) {
      try {
        await ctx.editMessageText(errorMessage, {
          parse_mode: 'Markdown' as const,
          ...errorKb
        });
      } catch (editError) {
        await ctx.reply(errorMessage, errorKb);
      }
    } else {
      await this.renderUiMessage(ctx, errorMessage, { ...errorKb });
    }
    
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery('❌ Ошибка при получении данных');
    }
  }
}
// Добавьте эти вспомогательные методы в класс:

/**
 * Экранирует специальные символы Markdown
 */
// In TelegramUIService - replace the escapeMarkdown method:
private escapeMarkdown(text: string | number | null | undefined): string {
  if (text === null || text === undefined) return 'не установлен';
  
  const textStr = String(text);
  
  // More comprehensive Markdown escaping
  return textStr
    .replace(/\\([_*[\]()~`>#+\-=|{}.!])/g, '\\\\$1')
    .replace(/([_*[\]()~`>#+\-=|{}.!])/g, '\\$1')
    .replace(/\-/g, '\\-')  // Escape hyphens
    .replace(/\./g, '\\.'); // Escape dots
}

// Alternative: Use HTML parsing instead of Markdown
private async renderSafeMessage(ctx: MyContext, text: string, extra: Record<string, any> = {}) {
  const safeText = this.removeMarkdown(text);
  
  const options = {
    parse_mode: 'HTML' as const,
    link_preview_options: { is_disabled: true },
    ...extra,
  };

  try {
    if (ctx.callbackQuery && 'message' in ctx.callbackQuery) {
      await ctx.telegram.editMessageText(
        ctx.chat?.id,
        ctx.callbackQuery.message.message_id,
        undefined,
        safeText,
        options,
      );
    } else {
      const sent = await ctx.reply(safeText, options);
      ctx.session.uiMessageId = sent.message_id;
    }
  } catch (error) {
    this.logger.error('Failed to send safe message:', error);
    // Final fallback - plain text
    try {
      const sent = await ctx.reply(safeText, {
        link_preview_options: { is_disabled: true },
        ...extra
      });
      ctx.session.uiMessageId = sent.message_id;
    } catch (finalError) {
      this.logger.error('Complete failure to send message:', finalError);
    }
  }
}

/**
 * Удаляет Markdown разметку из текста
 */
private removeMarkdown(text: string): string {
  return text.replace(/[*_`[\]()]/g, '');
}

  private getFieldMeta(field: string): { label: string; example?: string } {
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
      take_profit: '🔄 Тейк профит от DEX цены',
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

    return {
      label: fieldLabels[field] ?? field,
      example: examples[field],
    };
  }

  private buildFieldPrompt(field: string): string {
    const { label, example } = this.getFieldMeta(field);
    const lines = [`✏️ *Редактирование: ${label}*`, ''];
    if (example) {
      lines.push(example, '');
    }
    lines.push('Введите новое значение:');
    return lines.join('\n').trim();
  }

  private buildWebkeyPrompt(): string {
    return [
      '⚠️ web_key не установлен',
      '',
      'Для работы бота необходимо установить web_key.',
      'Пожалуйста, введите ваш web_key:',
    ].join('\n');
  }

  private async promptWebkeyUpdate(ctx: MyContext, statusMessage?: string) {
    const tgId = ctx.from?.id.toString();
    if (!tgId) {
      if (ctx.callbackQuery) {
        await ctx.answerCbQuery('❌ Не удалось определить ваш Telegram ID', { show_alert: true });
      } else {
        await this.renderUiMessage(ctx, '❌ Не удалось определить ваш Telegram ID');
      }
      return;
    }

    try {
      await this.usersService.findByTgId(tgId);
    } catch (error) {
      this.logger.error(`promptWebkeyUpdate: user not found ${tgId}`, error);
      await this.renderUiMessage(ctx, '❌ Профиль не найден. Обратитесь к администратору.');
      return;
    }

    const prompt = this.buildWebkeyPrompt();
    const message = statusMessage ? `${statusMessage}\n\n${prompt}` : prompt;
    const buttons = Markup.inlineKeyboard([
      [Markup.button.callback('🔙 Назад', 'main_menu')],
    ]);

    ctx.session.action = 'setting_webkey';
    const nextTempData = { ...(ctx.session.tempData ?? {}) };
    delete (nextTempData as any).statusMessage;
    nextTempData.webkeyPrompt = prompt;
    ctx.session.tempData = nextTempData;

    await this.renderUiMessage(ctx, message, { ...buttons });
  }

  // Вспомогательные методы
private parseNumber(value: string, min?: number, max?: number): number {
  const cleanValue = value.replace(/[^\d]/g, '');
  const num = parseInt(cleanValue);
  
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