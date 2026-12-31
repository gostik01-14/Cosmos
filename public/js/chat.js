'use strict';

// ------------------------------------------------------------
// 1. ПОДКЛЮЧЕНИЕ К СЕРВЕРУ
// ------------------------------------------------------------
const socket = io({ autoConnect: false });

// ------------------------------------------------------------
// 2. СОСТОЯНИЕ
// ------------------------------------------------------------
const state = {
    chats: [],
    currentChatId: null,
    drafts: new Map(),
    currentUser: null,
    profile: null,
    currentFolder: 'all',
    folders: [],
    folderRevision: -1,
    searchQuery: '',
    online: new Set(),        // логины собеседников, которые сейчас в сети
    replyTo: null,            // { id, author, text } - сообщение, на которое отвечаем
    selected: new Set(),      // id выделенных сообщений текущего чата
    recommendations: [],      // реальные пользователи из БД для окна «Новый чат»
    recoLoading: false,
    recoError: false,
    pending: new Set(),       // логины, для которых отправлен запрос на создание чата
};

// ------------------------------------------------------------
// 3. DOM-ССЫЛКИ
// ------------------------------------------------------------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const dom = {
    groupsContainer: $('#groupsContainer'),
    chatsList: $('#chatsList'),
    messagesContainer: $('#messagesContainer'),
    chatHeaderName: $('#chatHeaderName'),
    messageInput: $('#messageInput'),
    sendBtn: $('#sendBtn'),
    backBtn: $('#backToChatListBtn'),
    searchInput: $('#searchInput'),
    chatsCount: $('#chatsCount'),
    chatRadiosContainer: $('#chatRadiosContainer'),

    menuToggle: $('#chatMenuToggle'),
    menuDropdown: $('#chatMenuDropdown'),
    deleteChatBtn: $('#deleteChatBtn'),

    logoBtn: $('#logoBtn'),
    modalOverlay: $('#modalOverlay'),
    modalCloseBtn: $('#modalCloseBtn'),
    modalUsername: $('#modalUsername'),

    profileOverlay: $('#profileOverlay'),
    profileCloseBtn: $('#profileCloseBtn'),
    profileName: $('#profileName'),
    profileEmail: $('#profileEmail'),
    profileStatusDot: $('#profileStatusDot'),
    profileStatusText: $('#profileStatusText'),
    profileUsername: $('#profileUsername'),

    createChatOverlay: $('#createChatOverlay'),
    createChatCloseBtn: $('#createChatCloseBtn'),
    createChatSearch: $('#createChatSearch'),
    createChatAddBtn: $('#createChatAddBtn'),
    createChatUsers: $('#createChatUsers'),

    toast: $('#toastMessage'),
    toastText: $('#toastText'),
    addChatBtn: $('#addChatBtn'),
    chatArea: $('#chatArea'),

    chatHeaderStatus: $('#chatHeaderStatus'),
    chatHeaderStatusText: $('#chatHeaderStatusText'),
    replyBar: $('#replyBar'),
    replyBarAuthor: $('#replyBarAuthor'),
    replyBarText: $('#replyBarText'),
    replyBarClose: $('#replyBarClose'),
    msgContext: $('#msgContext'),
    msgContextHead: $('#msgContextHead'),
    ctxReply: $('#ctxReply'),
    ctxSelectLabel: $('#ctxSelectLabel'),
    selectBar: $('#selectBar'),
    selectBarCount: $('#selectBarCount'),
    selectBarForward: $('#selectBarForward'),
    selectBarCopy: $('#selectBarCopy'),
    selectBarCancel: $('#selectBarCancel'),
    forwardOverlay: $('#forwardOverlay'),
    forwardCloseBtn: $('#forwardCloseBtn'),
    forwardTitle: $('#forwardTitle'),
    forwardSearch: $('#forwardSearch'),
    forwardList: $('#forwardList'),
};

// ------------------------------------------------------------
// 4. ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// ------------------------------------------------------------
