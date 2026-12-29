import Parse from 'parse';
import { nextTick } from 'vue';
const { log } = useDevLog()

import { bookmarkUrlVariants } from '~/utils/bookmarkUrl'
import { vaporize } from '~/utils/vaporize'
import { expandImageMarkers } from '~/utils/imageMarkers'
import { articleHtml } from '~/utils/safeHtml'
import { mdEscape, renderMarkdown } from '~/utils/markdown'
import { applyMove } from '~/utils/boardTree'
import { referencesInHtml, referencesInText, tagsAfterEdit } from '~/utils/noteReferences'
import { tagFilter } from '~/utils/tagFilter'
import isEqual from 'lodash/isEqual.js'

import {
  feedbackStatusOptions,
  feedbackTypeOptions,
  feedbackPlatformOptions,
  filterOptions,
  defaultUserOptions,
  readerOptions as readerOptionsDefault,
} from '~/composables/useStoreConstants'
import { toUploadableImages, unreadableImageMessage } from '~/composables/useImageUploads'
import { splitByKind, unsupportedFileMessage } from '~/composables/useFileKinds'
import { useFeedbackApi, mergeFeedbackPost } from '~/composables/useFeedbackApi'
import { boardSites } from '~/composables/useBoards'
import { useOffline } from '~/composables/useOffline'
import { toHit } from '~/utils/offline/query'
import {
  EVERYWHERE, HIDDEN_PLACES, allowItems, clearViewCache, forgetItems, forgetViews, isGone, isIn,
  noteAdded, noteChanged, recallView, recentlyAdded, reconcileList, removeOldCopies, saveView, wasAdded, withChanges
} from '~/composables/useViewCache'
import { matchesState, stateClauses } from '~/utils/todos'

/** `options` with each label translated from `<ns>.<value>` (hyphens become underscores). */
const localisedOptions = (options, ns) => options.map(option => ({
  ...option,
  label: useNuxtApp().$i18n.t(`${ns}.${option.value.replace(/-/g, '_')}`)
}))

// const toaster = createToaster({ /* options */ });
/**
 * The one shape the store works in: `{ search: { hits } }`.
 *
 * `/api/v1/search` normalises Algolia's and Meilisearch's answers into that,
 * but a caller that reaches the backend directly (server-side render) gets
 * Meilisearch's own `{ results }` back — so accept both rather than silently
 * treating a perfectly good response as "no data" and keeping stale bookmarks
 * on screen.
 */
const normalizeSearchResponse = (response) => {
  if (!response) return null;
  const hits = response.search?.hits
    || response.hits
    || response.results
    || response.search?.results;
  if (!Array.isArray(hits)) return null;
  const source = response.search || response;
  return {
    search: {
      hits,
      nbHits: source.nbHits ?? source.totalHits ?? hits.length,
      page: source.page ?? 0,
      hitsPerPage: source.hitsPerPage ?? hits.length,
    }
  };
};

const Websites = Parse.Object.extend('websites');

/**
 * The row a card's hover is warming, if any. One slot and not a cache: the only
 * hover worth keeping is the one the user is about to click, and a map of every
 * card the pointer crossed would pin whole bookmark rows in memory for a
 * session. Module-level so Pinia does not make a Parse object reactive.
 */
let prefetchedWebsite = null;
const UserOptions = Parse.Object.extend("userOptions");
const BookmarksToImport = Parse.Object.extend('bookmarksToImport');

// Alert messages are rendered as Markdown, and shared boards carry other people's names.
// Whoever is waiting on the unlock dialog (see ensureBoardUnlocked). Not state:
// a function has no business in devtools or a serialised store.
let boardUnlockResolver = null

/** The API's answer for a password board asked for without a valid unlock token. */
const isBoardLockedError = (error) => (error?.statusCode || error?.status) === 423

// Notification polling lives outside the state: a timer is not something to serialise.
let notificationsTimer = null
const onNotificationsVisible = () => {
  if (!document.hidden) useStore().fetchNotifications()
}

/** Whether a card is of one of `bookmarkTypes`. */
const isOfType = (site, { value, filterType }) =>
  filterType === 'subType' ? [].concat(site.subType ?? []).includes(value) : site.type === value

/**
 * The list on screen, as `openView` and `refreshView` track it. Not state:
 * nothing draws from it, and it is only touched in the browser.
 */
const view = {
  name: null,        // the view opened last; null when /app has none yet
  key: null,         // what its copy is kept under, once there is an answer to keep
  run: 0,            // the latest request; answers to earlier ones are dropped
  refresh: null,     // that request's promise, while it runs
  boardSearch: ''    // text typed while a board is open, which narrows its cards
}

// The user the live subscriptions belong to, and their connection: 'new', 'up'
// or 'down'. Copies of a view are only kept and painted while it is up, since it
// is what takes a bookmark deleted or hidden on another device out of them.
let liveUserId = null
let liveListening = false
let liveState = 'new'
let stopListening = null // to what happens offline

// Loaded with the first text typed on a board, not with every page.
let Fuse = null

// The article asked for last, so a slower answer for another one is not shown over it.
let openRssItemId = null

export const useStore = defineStore('websitesStore', {
  state: () => ({
    modalState: {
      activeTab: 'readerMode',
      showSideBarOptions: false,
      fullPageScreenshotSize: {
        width: 0,
        height: 0
      },
      isCommentBeingDragged: false,
      commentBeingDragged: '',
      audioLoading: false,
      audio: null
    },
    filteredSites: [],
    trashedSites: [],
    trashLoading: false,
    showTrashModal: false,
    // The Private section. A scope like `activeBoard` and `rssScope` rather than
    // a modal like the trash: the grid, the sorting, the search box and the
    // bookmark modal all work inside it that way, for free.
    privateScope: false,
    // Per-tab and never persisted. Reloading the page asks for the password
    // again, which is the point of asking at all.
    privateUnlocked: false,
    showPrivateUnlockModal: false,
    showTagManagerModal: false,
    showGraphModal: false,
    graphFocus: null, // `{ kind, id }`: what the graph opens around, or everything
    webToShow: {},
    hasFocusTipTap: false,
    isEditingDrawing: false,

    // Last known server version of the text note for three-way merge.
    // Set when a note is opened or when a non-conflicting LiveQuery update arrives.
    lastServerTextNote: null,
    widePage: false,
    sitesSelected: [],
    currentUser: null,
    isLoggedIn: false,
    searchValue: '',
    draggedWebsite: null,
    draggedBoardId: null,        // a sidebar row mid-drag; keeps the file-upload overlay away
    collapsedBranches: [],       // folders closed in the sidebar (per tab; not persisted)

    pageNotesFocused: false,

    importAccessData: {},

    startLoadingSettings: false,
    startLoadingTipTap: false,

    loadingSignInWithApple: false,

    /**
     * Plan state comes from `GET /v1/me/entitlements` and nowhere else.
     *
     * Reading it off the Parse user row is what these three used to do, and
     * `user.get('currentPlan')` on a query that did not include the pointer
     * returns an unfetched stub whose every `.get()` answers `undefined` — so
     * a free user's limits read as `undefined` and nothing ever blocked.
     */
    entitlements: null, // the whole `/v1/me/entitlements` response
    userPlan: {},   // entitlements.plan — display only, never gate on planId
    usage: null,    // entitlements.usage — counts *with* the limits attached
    features: {},   // entitlements.features — gate on these
    importing: false,
    importCancelled: false, // set by cancelImport so the user update isn't announced as a completed import
    importLimit: 100,
    length: [],
    totalImportedBookmarks: 0,
    bookmarksToImport: [],
    selectedBookmarksToImport: [],
    showImportBookmarksModal: false,
    bookmarksToImportSubscription: null,
    importSessionSubscription: null,

    // Centralized import status used by ImportStatusModal and other components
    importStatus: {
      status: 'inactive',
      isActive: false,
      session: null,
      remaining: 0,
      failures: [],
      history: []
    },

    globalAudioInstance: null,

    allSitesLoaded: false,

    // Board state
    boards: [],
    automationToEdit: null,      // board id whose automation Settings → Automations should open
    typeIsActive: 'all',
    activeBoard: null,           // null = "All Bookmarks" view; object = board view
    activeBoardBookmarks: [],
    activeBoardTotalBookmarks: 0,
    boardContents: {},           // what each board opened holds, as the server says it: { types, subTypes, hasTodos }
    boardType: null,             // the `bookmarkTypes` entry narrowing the open board
    boardsLoaded: false,
    boardsLoading: false,
    showBoardModal: false,
    boardToEdit: null,           // null = create mode, object = edit mode
    // Locked boards. Per-tab and never persisted, like the Private section: a
    // reload asks again. `boardUnlocks[id]` is the unlock token of a password
    // board (null for a biometric one) and when it lapses.
    boardUnlocks: {},
    showBoardUnlockModal: false,
    boardToUnlock: null,
    newBoardParentId: null,      // folder a board made from its menu starts in
    newBoardWebsiteIds: [],      // bookmarks a board made from "Add to board" files on creation
    showFolderModal: false,
    folderToEdit: null,          // null = create mode, object = rename
    folderParentId: null,        // folder a new folder starts in
    showShareBoardModal: false,
    boardToShare: null,

    // Notification history (board shared with you, items added, people joining…).
    // The bell only exists once there is something to show: `notificationsTotal`
    // counts every row, read or not, so reading them all does not hide it.
    notifications: [],
    notificationsUnread: 0,
    notificationsTotal: 0,

    // RSS reader state
    //
    // `rssScope` is the one switch: null means the bookmark grid is showing,
    // anything else means the feed reader has taken over the content area.
    // Feeds and bookmarks are separate reading surfaces, not two filters over
    // one list, so selecting either clears the other.
    rssSubscriptions: [],
    rssSubscriptionsLoaded: false,
    rssSubscriptionsLoading: false,
    rssTotalUnread: 0,
    rssScope: null,              // null | 'all' | 'unread' | 'digest' | subscription id
    rssItems: [],
    rssCursor: null,
    rssAllLoaded: false,
    rssLoading: false,
    rssLoadingMore: false,
    activeRssItem: null,         // the full detail object, not the list row
    activeRssItemLoading: false,
    rssItemDetails: {},          // detail payloads by item id, prefetched after each page
    rssUnreadOnly: false,
    rssFilterText: '',
    showAddFeedModal: false,
    showFeedSettingsModal: false,
    feedToEdit: null,

    userColumnsToExclude: [
      'usage',
      'importedBookmarksArr',
      'failedToImport',
      'loginSessions',
      'dateImportStarted',
      'websiteUrls',
      'savedSites',
      'emailVerified',
      'emailSubscriptions',
      'categories',
      'authData',
      'tokenUsage'
    ],
    websiteColumnsToExclude: [
      'categories',
      'containsAdultContent',
      'done',
      // A Quickdraw snapshot is the whole document — every stroke, every point. Cards
      // render the exported PNG in OGImage and never need it, so it stays out of list
      // queries and is pulled per-row by fetchSingleWebsite when a modal opens.
      'drawing',
      'fromCache',
      // Per-image metadata for a multi-image bookmark. Cards only ever need the
      // cover (OGImage always mirrors it) and the count, which rides in from
      // the search document as imageCount. fetchSingleWebsite pulls the array
      // when the modal opens.
      'images',
      // The timestamped segments of an audio bite's transcript. A card shows
      // an excerpt of `siteBody` and never the segments, and an hour-long
      // recording's are thousands of rows — so they are pulled per-row when
      // the modal opens, the same way the drawing document is.
      'audioTranscript',
      // An app page's listing: description, release notes and screenshot URLs.
      // Cards never need it; queryModalWebsite pulls it when the modal opens.
      'appListing',
      // A shop page's price, gallery, details and reviews. Cards use OGImage.
      'product',
      // A recipe's ingredients, steps and notes. Cards read the small `recipeCard`
      // that rides in the search hit; queryModalWebsite pulls this on open.
      'recipe',
      'savedFrom',
      'siteBodyFile',
      'siteHtmlFile',
      'tokenUsage',
      'updatedAt',
      'user'
    ],

    /**
     * What the in-app recorder knows about the take in `filesToUpload` and a
     * picked file does not: how long it is, the waveform it drew, and that it
     * was recorded rather than chosen. Cleared with the upload.
     */
    audioMeta: null,

    audioStatus: '',


    parseConfig: {showMessageModal: false},

    readClipboardPermission: false,
    readGeoPermission: false,

    typeOfNewBookmark: 'empty',

    showSideBarOptions: false,
    activeTab: 'readerMode',
    showWebsiteModal: false,
    cardPosition: { x: null, y: null },

    totalAverageCost: 0,
    geoLocation: {
      latitude: null,
      longitude: null,
    },
    mousePosition: {
      x: null,
      y: null,
    },

    clipboardIsUrl: false,
    newUrlValue: '',

    userId: '',

    isAdmin: false,
    feedback: [],
    feedbackToDelete: [],
    feedbackToShow: {},
    

    showNewFeedbackModal: false,
    showFeedbackInfoModal: false,
    showFeedbackToDeleteModal: false,
    showUpgradeModal: false,
    // Whether this deployment bills at all (from the entitlements). Off by default, so pricing and
    // upgrade prompts never flash up on an install that has none.
    billingEnabled: false,
    showImportStatusModal: false,
    importingBookmarks: false,
    deleteModal: false,

    textNote: '',
    textNoteContent: '',

    showCommandBar: false,
    showWelcomeModal: false,
    showQuestionnaireModal: false,
    showAuthModal: false,
    shortcutsModal: false,
    dragImageModal: false,
    showSettingsModal: false,
    settingsLoader: false,
    isExportingBookmarksLoading: false,

    selectedTags: [],
    selectedColors: [],

    typesFilter: [],
    subTypesFilter: [],
    // Null is "everything"; the values are in utils/todos.js.
    todoFilter: null,
    openedFilter: null,
    // The bookmark whose reminder is being set, or null with the dialog closed.
    reminderSite: null,
    
    currentSearchType: null,

    recentSearches: [],
    pinnedSites: [],

    userApiKey: '',

    alert:{
      show: false,
      type: 'success',
      title: '',
      message: '',
      description: '',
      permanent: false,
      loader: false,
      position: 'top-right',
      onClickFunction: null,
      timeOnScreen: 3000,
      showCloseButton: true,
      confirm: null,
    },

    scrolled: false,
    scrolledToBottom: false,
    isMobile: false,
    
    showSideBar: false,

    displayMode: { id: 'grid', label: 'Grid', isMount: true },
    imageRatio: { id: 'original', label: 'Original', isMount: true },

    userOptions: { ...defaultUserOptions },

    isFirstTime: false,

    userInfo:{
      username: '',
      email: '',
    },

    useEmbeddings: false,
    isSearching: false,

    websiteCount: 0, // how many the view holds; 0 when only paging to the end tells

    activeElement: null,
    pasteBoard: null,

    isLoadingMore: false,

    loading: true,
    filesToUpload: [],
    imageTags: [],
    fileUrl: '',
    hitsPerPage: 40,

    currentPage: 0,

    readerOptions: { ...readerOptionsDefault },
    typeOptions: [
      { label: 'Website', value: 'website', icon: 'i-heroicons-link' },
      { label: 'Text Note', value: 'textNote', icon: 'i-heroicons-pencil' },
      { label: 'Drawing', value: 'drawing', icon: 'i-heroicons-paint-brush' },
      { label: 'Image', value: 'image', icon: 'i-heroicons-photo' },
      { label: 'PDF', value: 'pdf', icon: 'i-heroicons-document-text' },
      { label: 'Audio', value: 'audio', icon: 'i-heroicons-microphone' },
      { label: 'Movie', value: 'movie', icon: 'i-heroicons-film' },
      { label: 'Game', value: 'game', icon: 'i-tabler-device-gamepad' },
      { label: 'Recipe', value: 'recipe', icon: 'i-tabler-chef-hat' },
      { label: 'Place', value: 'place', icon: 'i-tabler-map-pin' },
    { label: 'Book', value: 'book', icon: 'i-tabler-book' },
    ],
    bookmarkTypes: [
      { label: 'Website', value: 'website', icon: 'link', filterType: 'mainType' },
      { label: 'Article', value: 'article', icon: 'news', filterType: 'subType' },
      { label: 'Text Note', value: 'textNote', icon: 'pencil', filterType: 'mainType' },
      { label: 'Drawing', value: 'drawing', icon: 'brush', filterType: 'mainType' },
      { label: 'Image', value: 'image', icon: 'photo', filterType: 'mainType' },
      { label: 'PDF', value: 'pdf', icon: 'file-text', filterType: 'mainType' },
      { label: 'Audio', value: 'audio', icon: 'microphone', filterType: 'mainType' },
      { label: 'Music', value: 'music', icon: 'music', filterType: 'mainType' },
      { label: 'Movie', value: 'movie', icon: 'movie', filterType: 'mainType' },
      { label: 'Game', value: 'game', icon: 'games', filterType: 'mainType' },
      { label: 'Recipe', value: 'recipe', icon: 'recipe', filterType: 'mainType' },
      { label: 'Places', value: 'place', icon: 'place', filterType: 'mainType' },
    { label: 'Books', value: 'book', icon: 'book', filterType: 'mainType' },
    ],
    filterOptions: [...filterOptions],
    viewingOptions: [
      { id: 'Grid', label: 'Grid' },
      { id: 'List', label: 'List' },
      // { id: 'Compact', label: 'Compact' },
    ],
    imageRatioOptions: [
      { id: 'original', label: 'Original' },
      { id: '4-3', label: '4/3' },
      { id: '16-9', label: '16/9' },
    ],

    // The catalogue, from `GET /v1/plans` via `fetchPlans()`. One entry per
    // plan row (plus_monthly, plus_yearly, …), not per pricing card.
    plans: [],
    
    showLinkDialog: false,

    // Set when the server rendered the view the page opened on
    _ssrHydrated: false,

  }),

  getters: {
    // Read, not stored: the labels are translated each time so they follow the
    // locale. The constants carry only the values and icons.
    feedbackStatusOptions: () => localisedOptions(feedbackStatusOptions, 'feedback.options.status'),
    feedbackTypeOptions: () => localisedOptions(feedbackTypeOptions, 'feedback.options.type'),
    feedbackPlatformOptions: () => localisedOptions(feedbackPlatformOptions, 'feedback.options.platform'),

    /** The boards bookmarks can be filed into: `boards` minus the folders that only hold them. */
    plainBoards() {
      return this.boards.filter(b => b.kind !== 'folder');
    },

    /** The board on screen, as the sidebar has it: the copy that renames and settings keep current. */
    openBoard() {
      return this.activeBoard && (this.boards.find(b => b.id === this.activeBoard.id) ?? this.activeBoard)
    },

    /** The type pills worth showing: all of them, or on a board the ones it has something for. */
    typePills() {
      if (!this.activeBoard) return this.bookmarkTypes
      const contents = this.boardContents[this.activeBoard.id]
      // A server that doesn't say: any of them might be there.
      if (contents === null) return this.bookmarkTypes
      const sites = this.viewSites()
      return this.bookmarkTypes.filter(type =>
        type.value === this.boardType?.value
        || contents?.[type.filterType === 'subType' ? 'subTypes' : 'types'].includes(type.value)
        || sites.some(site => isOfType(site, type))
      )
    },

    /**
     * The board on screen, when what is saved now should land in it: paste,
     * drop, Quick save and the composer's default board all read this. None
     * in the feed reader, and none on a board shared with the user to view.
     */
    boardForNewSaves() {
      const board = this.openBoard;
      if (this.rssScope !== null || !board) return null;
      return board.kind === 'folder' || board.role === 'viewer' ? null : board;
    },

    isListView() {
      return this.userOptions.displayMode === 'list';
    },

    // ── RSS reader getters ──────────────────────────────────────────

    /** True whenever the feed reader has taken over the content area. */
    isRssActive() {
      return this.rssScope !== null
    },

    /**
     * True when a sidebar scope (board / feed / type / private) owns the
     * content area. The unfiltered library search must not run underneath one
     * — it would replace the scoped rows with every bookmark.
     */
    scopeOwnsView() {
      return Boolean(
        this.rssScope !== null ||
        this.activeBoard ||
        this.privateScope ||
        this.typesFilter.length > 0 ||
        this.subTypesFilter.length > 0 ||
        this.selectedTags.length > 0 ||
        this.todoFilter ||
        this.openedFilter
      )
    },

    /** The to-do and opened filters, as utils/todos.js takes them. */
    stateFilter() {
      return { todo: this.todoFilter, opened: this.openedFilter }
    },

    /** Which list is on screen. Holds everything that changes what the server answers. */
    viewName() {
      if (this.rssScope !== null) return `feed ${this.rssScope}${this.rssUnreadOnly ? ' unread' : ''}`
      if (this.activeBoard) return `board ${this.activeBoard.id}`
      if (this.privateScope) return `private ${this.searchValue.trim()}`
      const values = (filters) => filters.map(filter => filter.value)
      const text = this.searchValue.trim()
      return `library ${JSON.stringify([
        this.userOptions.orderBy, values(this.typesFilter), values(this.subTypesFilter),
        this.selectedTags, this.selectedColors.map(color => color.name),
        ...(this.todoFilter || this.openedFilter ? [this.stateFilter] : []), ...(text ? [text, this.useEmbeddings] : [])
      ])}`
    },

    /**
     * The subscription id the current scope restricts to, or null for the
     * 'all' and 'unread' scopes which span every feed.
     */
    rssSubscriptionId() {
      if (!this.rssScope || this.rssScope === 'all' || this.rssScope === 'unread' || this.rssScope === 'digest') return null
      return this.rssScope
    },

    rssActiveSubscription() {
      return this.rssSubscriptions.find(sub => sub.id === this.rssSubscriptionId) || null
    },

    /**
     * In-memory filtering of both lists. Never a request: typing should narrow
     * what is on screen instantly, and the backend has no article search in v1.
     */
    filteredRssSubscriptions() {
      const needle = (this.rssFilterText || '').trim().toLowerCase()
      if (!needle) return this.rssSubscriptions
      return this.rssSubscriptions.filter(sub => (sub.title || '').toLowerCase().includes(needle))
    },

    filteredRssItems() {
      const needle = (this.rssFilterText || '').trim().toLowerCase()
      if (!needle) return this.rssItems
      return this.rssItems.filter(item =>
        (item.title || '').toLowerCase().includes(needle) ||
        (item.feedTitle || '').toLowerCase().includes(needle) ||
        (item.excerpt || '').toLowerCase().includes(needle)
      )
    },

    rssScopeTitle() {
      if (this.rssScope === 'all') return 'All Articles'
      if (this.rssScope === 'unread') return 'Unread'
      if (this.rssScope === 'digest') return 'Digest'
      return this.rssActiveSubscription?.title || 'Feed'
    },

    // ── End RSS reader getters ──────────────────────────────────────

    isDesktop() {
      if(!window) return true;
      return window.innerWidth > 720;
    },

    /**
     * What is left of each metered allowance.
     *
     * The endpoint has already done this subtraction against the right limit,
     * including the unlimited case — which the old `limit - used` arithmetic
     * turned into `NaN`. `Infinity` here keeps `> 0` checks reading true.
     */
    usageLeft() {
      const remaining = (quota) => {
        if (!quota) return 0;
        if (quota.unlimited) return Infinity;
        return quota.remaining ?? 0;
      };

      return {
        audio: remaining(this.usage?.audio),
        bookmarks: remaining(this.usage?.bookmarks),
        // AI is optional in the answer; without it there is nothing to warn about.
        ai: this.usage?.ai ? remaining(this.usage.ai) : Infinity,
      };
    },

    isDark() {
      if(process.client){
          return window.matchMedia("(prefers-color-scheme: dark)").matches;
      }
      return false;
    },

    isGridView() {
      return this.userOptions.displayMode === 'grid';
    },

    /**
     * Import access is bought separately from any subscription and survives a
     * downgrade, so it is reported in its own block rather than as a plan the
     * user once held — `userPlan.history` never existed on the plan row.
     */
    hasPreviouslyPayedToImport(){
      return Boolean(this.entitlements?.importAccess?.hasUsedAccess);
    }
  },

  actions: {
    clickId(id){
      document.getElementById(id).click();
    },

    /** The type option (label, icon) for a post's type key; unknown keys read as their own label. */
    feedbackType(key) {
      return this.feedbackTypeOptions.find(option => option.value === key)
        || { label: key || useNuxtApp().$i18n.t('feedback.options.type.other'), value: key || 'other', icon: 'octicon:megaphone-16' };
    },

    /** Put a post fresh from HelpBites into the list and the open detail modal. */
    applyFeedbackPost(post) {
      if (!post?.id) return;
      if (!Array.isArray(this.feedback)) this.feedback = [];
      const index = this.feedback.findIndex(f => f.id === post.id);
      if (index === -1) this.feedback.push(post);
      else this.feedback[index] = mergeFeedbackPost(this.feedback[index], post);
      if (this.feedbackToShow?.id === post.id) {
        this.feedbackToShow = mergeFeedbackPost(this.feedbackToShow, post);
      }
    },

    removeHtml(html) {
      try{
        if(typeof html !== 'string') return ''
        return html.replace(/<\/?[^>]+(>|$)/g, '')
      }catch(error){
        return html
      }
    },

    randomGradient(seed = '') {
      const gradientCount = 35

      if (!seed) {
        return '/gradients/gradient' + (Math.floor(Math.random() * gradientCount) + 1) + '.jpg'
      }

      const normalizedSeed = String(seed)
      let hash = 0

      for (let i = 0; i < normalizedSeed.length; i++) {
        hash = ((hash << 5) - hash) + normalizedSeed.charCodeAt(i)
        hash |= 0
      }

      const gradientIndex = Math.abs(hash) % gradientCount + 1
      return '/gradients/gradient' + gradientIndex + '.jpg'
    },

    getUrl(url) {
      try {
        return url.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").split('/')[0];
      } catch (e) {
        return url;
      }
    },

    createDebounce() {
      let timeout = null;
      return async function (fnc, delayMs) {
        clearTimeout(timeout);
        timeout = setTimeout(async () => {
          await fnc();
        }, delayMs || 50);
      };
    },

    // ── The list on screen ──────────────────────────────────────────
    //
    // Every switch goes through `openView`: the copy kept of that view is
    // painted at once, and the server's answer, which is always asked for,
    // replaces it in place. `refreshView` is the second half alone, for a view
    // that is already up. The copies and the merging live in `useViewCache`.

    /** What the view's copy is kept under; null for one that is never kept. */
    viewKey() {
      const userId = Parse.User.current()?.id
      if (!userId || this.rssScope === 'digest') return null
      if (this.rssScope === null) {
        if (this.privateScope && !this.activeBoard) return null
        if (this.activeBoard) {
          // The sidebar's copy is the one that knows the lock.
          const listed = this.boards.find(board => board.id === this.activeBoard.id)
          if (this.activeBoard.lockType || listed?.lockType) return null
        } else if (this.searchValue.trim() || this.selectedColors.length) return null
      }
      return `${userId} ${this.viewName}`
    },

    /** The view's own cards: the grid's, unless text or a type is narrowing a board's. */
    viewSites() {
      return view.boardSearch || this.boardType ? this.activeBoardBookmarks : this.filteredSites
    },

    setViewSites(sites) {
      if (this.activeBoard) this.activeBoardBookmarks = sites
      if (this.boardType) sites = sites.filter(site => isOfType(site, this.boardType))
      this.filteredSites = view.boardSearch
        ? new Fuse(sites, { keys: ['siteTitle', 'siteDescription', 'url', 'tags'], threshold: 0.3 })
          .search(view.boardSearch).map(result => result.item)
        : sites
    },

    /** Narrow the open board to one of `bookmarkTypes`; the one it is on already, or null, takes that off. */
    setBoardType(type) {
      const sites = this.viewSites()
      this.boardType = type?.value === this.boardType?.value ? null : type
      this.setViewSites(sites)
      const total = this.activeBoardTotalBookmarks
      if (!this.boardType || sites.length >= total) return
      // The board comes a page at a time, and what was asked for may be on any of them.
      this.currentPage = Math.ceil(total / this.hitsPerPage) - 1
      this.loading = this.filteredSites.length === 0
      return this.refreshView()
    },

    /** Keep a copy of what is on screen, before its lists are handed to another view. */
    rememberView() {
      if (!view.key) return
      const isFeed = isIn(view.name, ['feed'])
      const items = isFeed ? this.rssItems : this.viewSites().filter(site => !site.isPlaceholder)
      // First page only: the rest is asked for again as the user scrolls.
      if (liveState === 'up') saveView(view.key, items.slice(0, isFeed ? 50 : this.hitsPerPage))
      view.key = null
    },

    /** Show what the scope and the filters now ask for. */
    openView() {
      // One click can get here twice: the action itself, and a watcher on what it changed.
      if (view.name === this.viewName) return view.refresh ?? this.refreshView()

      this.rememberView()
      const key = this.viewKey()
      let copy = liveState === 'up' ? recallView(key) : null
      // Results of the last search stay up while the next one runs.
      const isTyping = Boolean(this.searchValue.trim()) && !this.activeBoard
        && view.name?.split(' ')[0] === this.viewName.split(' ')[0]

      view.name = this.viewName
      view.boardSearch = ''
      this.boardType = null
      this.currentPage = 0
      this.allSitesLoaded = false
      this.websiteCount = 0

      if (this.rssScope !== null) {
        if (this.rssUnreadOnly) copy = copy?.filter(item => !item.isRead)
        this.rssItems = copy ?? []
        this.rssCursor = null
        this.rssAllLoaded = false
      } else {
        this.activeBoardBookmarks = []
        this.activeBoardTotalBookmarks = this.activeBoard?.bookmarkCount ?? 0
        if (copy || !isTyping) this.setViewSites(copy ?? [])
        this.loading = !copy
      }
      if (copy) view.key = key
      return this.refreshView()
    },

    /** Ask the server for the view on screen, and lay its answer over what is there. */
    refreshView() {
      const refresh = this.askForView(++view.run).finally(() => {
        if (view.refresh === refresh) view.refresh = null
      })
      view.refresh = refresh
      return refresh
    },

    async askForView(run) {
      this.rssLoading = this.rssScope !== null && this.rssScope !== 'digest'
      if (this.rssScope === 'digest') return // its pane loads its own

      for (let attempt = 1; run === view.run; attempt++) {
        try {
          const answer = await this.fetchView()
          if (run === view.run) this.showAnswer(answer)
          break
        } catch (error) {
          if (run !== view.run) return
          const status = error?.statusCode || error?.status
          if (this.activeBoard && isBoardLockedError(error)) return this.reopenLockedBoard()
          if (attempt === 1 && !(status >= 400 && status < 500)) {
            await new Promise(resolve => setTimeout(resolve, 250))
            continue
          }
          console.error('[MYSTORE] Could not load the view:', error)
          // Gone, or no longer shared with this user: its copy goes too.
          if (status === 403 || status === 404) {
            view.key = null
            if (this.rssScope !== null) this.rssItems = []
            else this.setViewSites([])
          }
          break
        }
      }

      if (run !== view.run) return
      this.loading = false
      this.rssLoading = false
    },

    /** From the server: everything the view has loaded so far, or one further `page` of it. */
    async fetchView(page = null) {
      if (this.rssScope !== null) {
        const { fetchItems } = useRssFeeds()
        const wanted = this.rssItems.length
        const request = {
          subscriptionId: this.rssSubscriptionId,
          unreadOnly: this.rssUnreadOnly || this.rssScope === 'unread',
          limit: wanted > 50 ? 100 : 50
        }
        const items = []
        let cursor = null
        do {
          const answer = await fetchItems({ ...request, cursor })
          items.push(...(answer.items || []))
          cursor = answer.nextCursor || null
        } while (cursor && items.length < wanted)
        return { items, cursor }
      }

      const ask = this.activeBoard ? this.fetchBoardPage : this.fetchSearchPage
      if (page !== null) return ask(page, this.hitsPerPage)

      // 400 a request keeps clear of the API's caps (500 for a board, 1000 for a search).
      const wanted = (this.currentPage + 1) * this.hitsPerPage
      const limit = Math.min(wanted, 400)
      const answers = await Promise.all(
        Array.from({ length: Math.ceil(wanted / limit) }, (_, index) => ask(index, limit))
      )
      return { total: answers[0].total, items: answers.flatMap(answer => answer.items).slice(0, wanted) }
    },

    async fetchBoardPage(page, limit) {
      const { id } = this.activeBoard
      const { board, items, totalBookmarks, contents } = await useBoards().fetchBoard(id, limit, page * limit, this.boardUnlockToken(id))
      // Only the device can check a biometric lock, so the server answers anyway.
      if (board?.lockType && !this.isBoardUnlocked(board)) throw Object.assign(new Error('Board locked'), { statusCode: 423 })
      if (page === 0) this.boardContents[id] = contents ?? null
      return { items: boardSites(items).map(withChanges), total: totalBookmarks || 0 }
    },

    async fetchSearchPage(page, hitsPerPage) {
      const filters = [
        ...this.selectedTags.map(tagFilter),
        ...this.selectedColors.map(color => `colorDescription CONTAINS ${color.name}`),
        ...this.typesFilter.filter(type => type.value !== 'default').map(type => `type = ${type.value}`),
        ...this.subTypesFilter.map(type => `subType = ${type.value}`),
        ...stateClauses(this.stateFilter)
      ]
      const answer = await this.search({ filters: filters.join(' AND '), page, hitsPerPage })
      if (!Array.isArray(answer?.search?.hits)) throw new Error('search returned no hits')
      // The search's total is an estimate, so paging ends on a short page instead.
      return { items: answer.search.hits.map(withChanges), total: 0 }
    },

    showAnswer({ items, total, cursor }) {
      const name = this.viewName

      if (this.rssScope !== null) {
        this.rssItems = reconcileList(this.rssItems, items, { id: 'id' })
        this.rssCursor = cursor
        this.rssAllLoaded = !cursor
        const details = this.rssItemDetails
        this.rssItemDetails = Object.fromEntries(
          this.rssItems.filter(item => details[item.id]).map(item => [item.id, details[item.id]])
        )
        this.prefetchRssItemDetails(this.rssItems)
      } else {
        this.setViewSites(reconcileList(
          this.viewSites(),
          items.filter(site => !isGone(site.objectId, name) && matchesState(site, this.stateFilter)),
          { extra: this.unlistedSites(items), extraLast: this.userOptions.orderBy === 'oldFirst' }
        ))
        this.websiteCount = total
        if (this.activeBoard) this.activeBoardTotalBookmarks = total
        this.allSitesLoaded = this.activeBoard ? items.length === 0 : items.length < this.hitsPerPage
      }

      view.name = name
      view.key = this.viewKey()
    },

    /** Cards an answer may not have yet: saves still in flight, and new ones the search index has yet to take. */
    unlistedSites(items) {
      if (this.privateScope || this.searchValue.trim() && !this.activeBoard || this.selectedColors.length) return []
      const saved = new Set(items.map(site => site.customId).filter(Boolean))
      const pending = this.viewSites().filter(site => site.isPlaceholder && !saved.has(site.customId))
      // Only the grid knows which new ones are in this board.
      if (this.activeBoard) return [...pending, ...this.viewSites().filter(site => !site.isPlaceholder && wasAdded(site.objectId))]

      const has = (value, wanted) => [].concat(value ?? []).includes(wanted)
      return [...pending, ...recentlyAdded().filter(site =>
        !isGone(site.objectId, this.viewName)
        && this.typesFilter.every(type => type.value === 'default' || site.type === type.value)
        && this.subTypesFilter.every(type => has(site.subType, type.value))
        && this.selectedTags.every(tag => has(site.tags, tag))
        && matchesState(site, this.stateFilter)
      )]
    },

    /**
     * Take bookmarks out of `places`: off the screen when it shows one of them,
     * and out of every copy. Returns what puts them back, for a change the
     * server then refuses.
     */
    dropSites(ids, places = EVERYWHERE) {
      const name = this.viewName
      const before = [this.viewSites(), this.pinnedSites]
      forgetItems(ids, places)
      if (isIn(name, places)) {
        const stays = site => !ids.includes(site.objectId)
        this.setViewSites(before[0].filter(stays))
        this.pinnedSites = before[1].filter(stays)
      }
      return () => {
        allowItems(ids)
        if (this.viewName !== name) return
        this.setViewSites(before[0])
        this.pinnedSites = before[1]
      }
    },

    /** Back on this tab, or back online: anything on screen may have changed meanwhile. */
    refreshOnReturn() {
      if (view.name === null) return
      this.refreshView()
      this.fetchBoards()
      if (this.rssSubscriptionsLoaded) this.fetchRssSubscriptions()
    },

    /** Sign-out: nothing this user has loaded is left for the next one. */
    forgetUserData() {
      clearViewCache()
      // The copy for offline stays: a session that ended may have changes left to send.
      // `logout` is where it goes.
      useOffline().stop()
      this.closeLiveQuery()
      Object.assign(view, { name: null, key: null, run: view.run + 1, boardSearch: '' })
      Object.assign(this, {
        filteredSites: [], pinnedSites: [], trashedSites: [], sitesSelected: [], webToShow: {}, loading: true,
        boards: [], boardsLoaded: false, boardUnlocks: {}, activeBoard: null, activeBoardBookmarks: [], activeBoardTotalBookmarks: 0,
        boardContents: {}, boardType: null,
        rssSubscriptions: [], rssSubscriptionsLoaded: false, rssTotalUnread: 0, rssScope: null, rssItems: [], rssItemDetails: {}, activeRssItem: null,
        privateScope: false, privateUnlocked: false, searchValue: '',
        typesFilter: [], subTypesFilter: [], selectedTags: [], selectedColors: [],
        todoFilter: null, openedFilter: null, reminderSite: null,
        entitlements: null, usage: null, userPlan: {}, features: {}
      })
    },

    // ── End of the list on screen ───────────────────────────────────

    setFilterType(type) {
      // only add if it does not already exist
      this.searchValue = this.searchValue.replace(':', '')
      this.typesFilter.push(type)
      this.searchSites(this.searchValue)
    },

    setSearchType(type, removeAllFilters = false) {
      // Type filters apply to the library, so picking one leaves the Private
      // section the same way it clears an active board.
      this.privateScope = false
      // Clear active board when using type filters — they apply globally
      this.activeBoard = null
      this.leaveReader()

      let filter = {
        label: type.label,
        value: type.value,
        icon: type.icon,
        filterType: type.filterType
      }

      log('type: ', type)

      if(removeAllFilters) {
        this.typesFilter = []
        this.subTypesFilter = []
        this.searchSites(this.searchValue)
        return
      }


      // Check if filter already exists in the appropriate array
      let existsInTypes = this.typesFilter.find((item) => {
        return item.value === type.value
      })
      let existsInSubTypes = this.subTypesFilter.find((item) => {
        return item.value === type.value
      })

      // If filter exists, remove it
      if (existsInTypes || existsInSubTypes) {
        this.removeFilter(filter)
        return
      }
      
      // Clear filters and add the new one to the appropriate array
      this.typesFilter = [];
      this.subTypesFilter = [];

      if(type.filterType == 'mainType') {
        this.typesFilter.push(filter)
      } else if(type.filterType == 'subType') {
        this.subTypesFilter.push(filter)
      }

      this.searchSites(this.searchValue)
    },

    /**
     * Pick a to-do or opened filter: `'todoFilter'` or `'openedFilter'`, and one of its values or null for
     * everything. They go over the whole library, so like a type filter one leaves the board, the Private
     * section or the reader. A type, a tag and a search term stay, and narrow it further.
     */
    setStateFilter(name, value) {
      if (value) {
        this.privateScope = false
        this.activeBoard = null
      }
      this[name] = value
      this.searchSites(this.searchValue)
    },

    getBadgeColor(status, type) {
      const baseClass = 'shadow-sm';
      status = status?.toLowerCase() || status
      const statusValue = (status.value || status).toLowerCase();

      if (statusValue.includes('done')) {
        if(type == 'text') return 'text-white'
        if(type == 'bg') return `bg-green-500 dark:bg-green-400 ${baseClass}`
        if(type == 'border') return 'border-green-500 dark:bg-green-400'
      }

      if(statusValue.includes('in-progress')) {
        if(type == 'text') return 'text-white'
        if(type == 'bg') return `bg-cyan-500 dark:bg-cyan-400 ${baseClass}`
        if(type == 'border') return 'border-cyan-500 dark:bg-cyan-400'
      }

      if(statusValue.includes('backlog')) {
        if(type == 'text') return 'text-white'
        if(type == 'bg') return `bg-yellow-500 dark:bg-yellow-400 ${baseClass}`
        if(type == 'border') return 'border-yellow-500 dark:bg-yellow-400'
      }

      if(statusValue.includes('pending')) {
        if(type == 'text') return 'text-neutral-700 dark:text-neutral-200'
        if(type == 'bg') return `bg-white dark:bg-neutral-900 ${baseClass}`
        if(type == 'border') return 'border-white dark:bg-neutral-400'
      }

      if(statusValue.includes('closed')) {
        if(type == 'text') return 'text-white'
        if(type == 'bg') return `bg-red-500 dark:bg-red-400 ${baseClass}`
        if(type == 'border') return 'border-red-500 dark:bg-red-400'
      }

      // Default case
      if(type == 'text') return 'text-white'
      if(type == 'bg') return `bg-gray-500 dark:bg-gray-400 ${baseClass}`
      if(type == 'border') return 'border-gray-500 dark:bg-gray-400'
    },

    async setPin(website, pinValue) {
      try {

        if (!website) return

        pinValue = pinValue !== undefined ? pinValue : !website.pinned;
        website.pinned = pinValue;

        const exists = this.pinnedSites.find((item) => item.objectId === website.objectId);

        if (website.pinned && !exists) {
          this.pinnedSites.push(website);
        } else if (!website.pinned) {
          this.pinnedSites = this.pinnedSites.filter((site) => site.objectId !== website.objectId);
        }

        this.pinnedSites.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        await this.saveUpdatedSite(website.objectId, 'pinned', website.pinned);
        return 'done';
      } catch (error) {
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.bookmark.pin_error'), type: 'danger'});
        log("error: ", error);
        return 'error';
      }
    },

    /**
     * Hide bookmarks, or unhide them.
     *
     * `'library'` takes them out of the grid, out of search and out of every
     * type/tag/colour filter, but leaves them in any board they're already in.
     * `'everywhere'` takes them out of the boards too. `''` puts them back.
     *
     * Goes through the backend rather than `saveUpdatedSite`, because a client
     * Parse write reaches the search index by way of the afterSave trigger and
     * a full re-index — seconds during which a bookmark the user just hid is
     * still turning up in search.
     */
    async setHiddenFrom(websites, hiddenFrom) {
      const list = (Array.isArray(websites) ? websites : [websites]).filter(Boolean);
      const ids = list.map((site) => site.objectId).filter(Boolean);
      if (ids.length === 0) return 'error';

      const previous = list.map((site) => site.hiddenFrom || '');

      // Snapshot before the arrays change, the way deleteItems does, so the
      // card animates out rather than blinking.
      if (process.client && isIn(this.viewName, HIDDEN_PLACES[hiddenFrom])) {
        vaporize(ids.flatMap((id) => [...document.querySelectorAll(`[id^="bookmarkCard-${id}"]`)]));
      }

      list.forEach((site) => { site.hiddenFrom = hiddenFrom; });
      const putBack = this.dropSites(ids, HIDDEN_PLACES[hiddenFrom]);

      try {
        const { backendFetch } = useBackendFetch();
        const response = await backendFetch('bookmarks/visibility', {
          method: 'POST',
          body: { ids, hiddenFrom }
        });

        // The route reports whether the search index actually took the change.
        // Saying nothing here would leave the user believing a bookmark is out
        // of sight while search still returns it.
        if (response && response.indexed === false) {
          this.showAlert({
            message: useNuxtApp().$i18n.t('alerts.bookmark.hide_index_lag'),
            type: 'warning'
          });
        }
        return 'done';
      } catch (error) {
        list.forEach((site, index) => { site.hiddenFrom = previous[index]; });
        putBack();
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.bookmark.hide_error'), type: 'danger' });
        log('error setting bookmark visibility: ', error);
        return 'error';
      }
    },

    /** Show the Private section. The caller is responsible for the unlock. */
    async enterPrivateScope() {
      this.leaveReader();
      this.activeBoard = null;
      this.typesFilter = [];
      this.subTypesFilter = [];
      this.todoFilter = null;
      this.openedFilter = null;
      this.privateScope = true;
      this.searchValue = '';
      await this.openView();
    },

    /** Back to the library. */
    async exitPrivateScope() {
      if (!this.privateScope) return;
      this.privateScope = false;
      this.searchValue = '';
      await this.openView();
    },

    async loadMoreSites() {
      if (this.isLoadingMore || this.filteredSites.length === 0) return;
      this.isLoadingMore = true;
      try {
        // A refresh still under way decides what the next page is.
        await view.refresh;
        if (this.allSitesLoaded) return;

        const run = view.run;
        const page = this.currentPage + 1;
        const { items, total } = await this.fetchView(page);
        // Another view, or a refresh of all of this one, took over.
        if (run !== view.run) return;

        this.currentPage = page;
        this.allSitesLoaded = items.length === 0;
        this.websiteCount = total;
        const sites = this.viewSites();
        const listed = new Set(sites.map((site) => site.objectId));
        this.setViewSites([
          ...sites,
          ...items.filter((site) => !listed.has(site.objectId)
            && !isGone(site.objectId, this.viewName) && matchesState(site, this.stateFilter))
        ]);
      } catch (error) {
        console.error('[MYSTORE] Error loading more bookmarks:', error);
      } finally {
        this.isLoadingMore = false;
      }
    },

    // ── Board actions ─────────────────────────────────────────────────

    async fetchBoards() {
      if (this.boardsLoading) return
      this.boardsLoading = true
      try {
        const { fetchBoards: useFetchBoards } = useBoards()
        // console.log('[MYSTORE] fetchBoards: ', useFetchBoards)
        const response = await useFetchBoards()
        this.boards = reconcileList(this.boards, response.boards || [], { id: 'id' })
        this.boardsLoaded = true
        // A board someone shared with you can vanish between two fetches.
        if (this.activeBoard && !this.boards.some(b => b.id === this.activeBoard.id)) this.clearActiveBoard()
      } catch (error) {
        console.error('[MYSTORE] Error fetching boards:', error)
        return
      } finally {
        this.boardsLoading = false
      }
      // Boards loading is the first sign of a signed-in session.
      this.startNotificationsPolling()
      await this.acceptPendingInvite()
    },

    /**
     * Finish an invitation that was opened from an emailed link while signed
     * out. `/invite/<token>` only parks the token; the account it belongs to
     * is whoever signs in next, so the accepting happens here.
     */
    async acceptPendingInvite() {
      if (!import.meta.client) return
      let token = null
      try { token = localStorage.getItem('pendingInviteToken') } catch { /* storage blocked */ }
      if (!token || !Parse.User.current()) return
      // Cleared first: a second fetchBoards mid-request must not accept it twice.
      try { localStorage.removeItem('pendingInviteToken') } catch { /* storage blocked */ }
      try {
        const { acceptBoardInvite } = useBoards()
        const { board } = await acceptBoardInvite(token)
        if (board && !this.boards.some(b => b.id === board.id)) this.boards.push(board)
        this.showAlert({ message: board?.name ? useNuxtApp().$i18n.t('alerts.core_store.board_joined', { name: mdEscape(board.name) }) : useNuxtApp().$i18n.t('alerts.core_store.invite_accepted') })
        if (board) await this.selectBoard(board)
        this.fetchNotifications()
      } catch (error) {
        console.error('[MYSTORE] Error accepting board invite:', error)
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.invite_invalid'), type: 'danger' })
      }
    },

    /** The library, down to what carries `tag`. */
    showTag(tag) {
      if (this.activeBoard?.lockType) this.relockBoard(this.activeBoard.id)
      this.leaveReader()
      Object.assign(this, {
        activeBoard: null, privateScope: false, searchValue: '',
        typesFilter: [], subTypesFilter: [], selectedColors: [], selectedTags: [tag],
        todoFilter: null, openedFilter: null
      })
      return this.openView()
    },

    /** Everything, or what is around `focus` (`{ kind, id }`). */
    openGraph(focus = null) {
      this.graphFocus = focus
      this.showGraphModal = true
    },

    async selectBoard(board) {
      if (!board?.id) return
      // Toggle off if clicking the same board
      if (this.activeBoard?.id === board?.id) {
        this.clearActiveBoard()
        return
      }
      // Leaving a locked board locks it again.
      if (this.activeBoard?.lockType) this.relockBoard(this.activeBoard.id)

      // A locked board opens only after its unlock; nothing of it is fetched before.
      // The sidebar's copy is the one that knows the lock, `board` may be a stale one.
      const lock = this.boards.find(b => b.id === board.id)?.lockType ?? board.lockType
      if (lock && !this.isBoardUnlocked({ ...board, lockType: lock })) {
        const unlocked = await this.ensureBoardUnlocked({ ...board, lockType: lock })
        if (unlocked) return this.selectBoard(board)
        // Closed without unlocking, with nothing else on screen: show the library.
        if (view.name === null) this.openView()
        return
      }

      this.leaveReader()
      // A board and the Private section are two different places; picking one
      // leaves the other.
      this.privateScope = false
      this.typesFilter = []
      this.subTypesFilter = []
      this.todoFilter = null
      this.openedFilter = null
      this.activeBoard = board
      this.openView()
    },

    /**
     * The server says the open board is locked (the unlock lapsed, or a lock
     * was set elsewhere): take it off the screen and ask for the unlock.
     */
    reopenLockedBoard() {
      const board = this.activeBoard
      this.relockBoard(board.id)
      this.activeBoard = null
      Object.assign(view, { name: null, key: null, boardSearch: '' })
      this.boardType = null
      this.activeBoardBookmarks = []
      this.filteredSites = []
      this.loading = false
      return this.selectBoard({ ...board, lockType: board.lockType || 'password' })
    },

    // ── Locked boards ──

    /** The token a password board's requests carry, while its unlock lasts. */
    boardUnlockToken(boardId) {
      const unlock = this.boardUnlocks[boardId]
      return unlock && unlock.expiresAt > Date.now() ? unlock.token : null
    },

    /** Every password board's token that still lasts: deleting a folder takes those of the boards in it. */
    heldUnlockTokens() {
      return Object.keys(this.boardUnlocks).map(id => this.boardUnlockToken(id)).filter(Boolean).join(',') || null
    },

    isBoardUnlocked(board) {
      if (!board?.lockType) return true
      const unlock = this.boardUnlocks[board.id]
      return Boolean(unlock) && unlock.expiresAt > Date.now()
    },

    markBoardUnlocked(board, token = null, expiresAt = Date.now() + 30 * 60 * 1000) {
      this.boardUnlocks = { ...this.boardUnlocks, [board.id]: { token, expiresAt } }
    },

    relockBoard(boardId) {
      if (!(boardId in this.boardUnlocks)) return
      const { [boardId]: _gone, ...rest } = this.boardUnlocks
      this.boardUnlocks = rest
    },

    /** Raise the unlock dialog for a locked board. Resolves true once it is unlocked, false if the dialog is closed. */
    ensureBoardUnlocked(board) {
      if (this.isBoardUnlocked(board)) return Promise.resolve(true)
      boardUnlockResolver?.(false)
      return new Promise((resolve) => {
        boardUnlockResolver = resolve
        this.boardToUnlock = board
        this.showBoardUnlockModal = true
      })
    },

    finishBoardUnlock(unlocked) {
      const resolve = boardUnlockResolver
      boardUnlockResolver = null
      this.showBoardUnlockModal = false
      resolve?.(unlocked)
    },

    clearActiveBoard() {
      if (this.activeBoard?.lockType) this.relockBoard(this.activeBoard.id)
      this.activeBoard = null
      this.openView()
    },


    // ── Board menu actions (sidebar context menu and the edit modal share these) ──

    openShareBoard(board) {
      this.boardToShare = board
      this.showShareBoardModal = true
    },

    /** Replace a board in the sidebar list (and the open view) with a fresher copy. */
    replaceBoard(board) {
      if (!board?.id) return
      const idx = this.boards.findIndex(b => b.id === board.id)
      const before = this.boards[idx]
      if (idx !== -1) this.boards[idx] = { ...before, ...board }
      if (this.activeBoard?.id === board.id) this.activeBoard = { ...this.activeBoard, ...board }
      // Its bookmarks have just left the library, or returned to it.
      if (['lockType', 'showInEverything'].some(key => key in board && board[key] !== before?.[key])) {
        forgetViews()
        this.refreshView()
      }
    },

    /** Give a board its own card look (`utils/cardLook.js`), or null for the usual one. Drawn before the server has it. */
    async setBoardLook(board, cardLook) {
      const before = board.cardLook ?? null
      this.replaceBoard({ id: board.id, cardLook })
      try {
        const answer = await useBoards().updateBoard(board.id, { cardLook })
        this.replaceBoard({ id: board.id, cardLook: answer.board?.cardLook ?? null })
      } catch (error) {
        console.error('[MYSTORE] Could not save the card look:', error)
        this.replaceBoard({ id: board.id, cardLook: before })
        this.showAlert({ message: useNuxtApp().$i18n.t('settings.card_look_failed'), type: 'danger' })
      }
    },

    /** Drop a board and everything under it from the sidebar, closing its view if open. */
    forgetBoard(boardId) {
      // Sub-collections go with the parent on the server, so they have to go
      // here too — otherwise the sidebar keeps drawing boards that no longer
      // exist until the next fetch.
      const gone = new Set([boardId])
      for (const board of this.boards) {
        if ((board.path ?? []).includes(boardId)) gone.add(board.id)
      }
      this.boards = this.boards.filter(b => !gone.has(b.id))
      if (gone.has(this.activeBoard?.id)) this.clearActiveBoard()
    },

    /**
     * Apply a drag: show it at once, then tell the server. The server is the
     * judge of a move (cycles, depth), so a refusal puts the sidebar back.
     */
    async reorderBoardsAction(parentId, orderedIds) {
      const before = this.boards
      this.boards = applyMove(before, parentId, orderedIds)
      try {
        const { reorderBoards } = useBoards()
        await reorderBoards(parentId, orderedIds)
        return true
      } catch (error) {
        console.error('Error moving board:', error)
        this.boards = before
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.board_move_failed'), type: 'danger' })
        return false
      }
    },

    toggleBranch(boardId) {
      this.collapsedBranches = this.collapsedBranches.includes(boardId)
        ? this.collapsedBranches.filter(id => id !== boardId)
        : [...this.collapsedBranches, boardId]
    },

    expandBranch(boardId) {
      if (boardId) this.collapsedBranches = this.collapsedBranches.filter(id => id !== boardId)
    },

    openFolderModal(folder = null, parentId = null) {
      this.folderToEdit = folder
      this.folderParentId = parentId
      this.showFolderModal = true
    },

    /** New board from a folder's menu: the board modal opens already inside it. */
    openNewBoardIn(parentId) {
      this.boardToEdit = null
      this.newBoardParentId = parentId
      this.showBoardModal = true
    },

    /** New board from a bookmark's "Add to board" menu: the bookmarks go in once it's made. */
    openNewBoardFor(websiteIds) {
      this.boardToEdit = null
      this.newBoardParentId = null
      this.newBoardWebsiteIds = [...websiteIds]
      this.showBoardModal = true
    },

    async duplicateBoardAction(board) {
      try {
        const { duplicateBoard } = useBoards()
        const response = await duplicateBoard(board.id)
        this.boards.push(response.board)
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.board_duplicated', { count: response.copiedBookmarks }, response.copiedBookmarks) })
        return true
      } catch (error) {
        console.error('Error duplicating board:', error)
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.board_duplicate_error'), type: 'danger' })
        return false
      }
    },

    async archiveBoardAction(board) {
      try {
        const { setBoardArchived } = useBoards()
        await setBoardArchived(board.id, true)
        // Archived boards leave the sidebar; they keep their contents and come
        // back with `includeArchived`.
        this.boards = this.boards.filter(b => b.id !== board.id)
        if (this.activeBoard?.id === board.id) this.clearActiveBoard()
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.board_archived') })
        return true
      } catch (error) {
        console.error('Error archiving board:', error)
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.board_archive_error'), type: 'danger' })
        return false
      }
    },

    async deleteBoardAction(board, { alreadyConfirmed = false } = {}) {
      const folder = board.kind === 'folder'
      const t = useNuxtApp().$i18n.t
      const confirmed = alreadyConfirmed || await this.confirmAlert({
        message: t('alerts.core_store.board_delete_title', { name: mdEscape(board.name) }),
        description: folder
          ? t('alerts.core_store.folder_delete_description')
          : board.shared
            ? t('alerts.core_store.board_delete_shared_description')
            : t('alerts.core_store.board_delete_description'),
        confirmLabel: t('common.delete'),
        cancelLabel: t('common.cancel'),
        type: 'danger'
      })
      if (!confirmed) return false
      // Deleting a password board takes its password, the way reading it does.
      if (board.lockType === 'password' && !await this.ensureBoardUnlocked(board)) return false
      try {
        const { deleteBoard } = useBoards()
        await deleteBoard(board.id, this.heldUnlockTokens())
        this.forgetBoard(board.id)
        this.showAlert({ message: folder ? useNuxtApp().$i18n.t('alerts.core_store.folder_deleted') : useNuxtApp().$i18n.t('alerts.core_store.board_deleted') })
        return true
      } catch (error) {
        // Locked elsewhere, lapsed meanwhile, or a locked board inside this folder: the server says
        // which one. Ask for its password, then go on.
        if (isBoardLockedError(error)) {
          const locked = { ...(error.data?.data?.data?.board ?? board), lockType: 'password' }
          this.relockBoard(locked.id)
          return await this.ensureBoardUnlocked(locked) && this.deleteBoardAction(board, { alreadyConfirmed: true })
        }
        console.error('Error deleting board:', error)
        this.showAlert({ message: folder ? useNuxtApp().$i18n.t('alerts.core_store.folder_delete_error') : useNuxtApp().$i18n.t('alerts.core_store.board_delete_error'), type: 'danger' })
        return false
      }
    },

    async leaveBoardAction(board) {
      const confirmed = await this.confirmAlert({
        message: useNuxtApp().$i18n.t('alerts.core_store.board_leave_title', { name: mdEscape(board.name) }),
        description: useNuxtApp().$i18n.t('alerts.core_store.board_leave_description'),
        confirmLabel: useNuxtApp().$i18n.t('alerts.core_store.board_leave_confirm'),
        cancelLabel: useNuxtApp().$i18n.t('common.cancel'),
        type: 'danger'
      })
      if (!confirmed) return false
      try {
        const { removeBoardMember } = useBoards()
        await removeBoardMember(board.id, 'me')
        this.forgetBoard(board.id)
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.board_left') })
        return true
      } catch (error) {
        console.error('Error leaving board:', error)
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.board_leave_error'), type: 'danger' })
        return false
      }
    },

    /** Whether a card on a shared board is someone else's bookmark (the owner's ACL keeps us out of its row). */
    isForeignBoardItem(website) {
      // Cards render on the server too, and there is no signed-in user there to compare with.
      if (!import.meta.client) return false
      const by = website?._boardMembership?.addedBy?.id
      return Boolean(by) && by !== Parse.User.current()?.id
    },

    // ── End board actions ───────────────────────────────────────────

    // ── Notification actions ────────────────────────────────────────

    async fetchNotifications() {
      try {
        const { fetchNotifications } = useNotifications()
        const topId = this.notifications[0]?.id
        const response = await fetchNotifications()
        this.notifications = response.notifications || []
        this.notificationsUnread = response.unreadCount ?? 0
        this.notificationsTotal = response.total ?? this.notifications.length

        // Access changes land in the sidebar without a reload: a board that was
        // just shared with you, or one you lost.
        const seenAt = this.notifications.findIndex(n => n.id === topId)
        const fresh = topId ? this.notifications.slice(0, seenAt === -1 ? undefined : seenAt) : []
        if (fresh.some(n => ['board_shared', 'role_changed', 'board_unshared'].includes(n.type))) await this.fetchBoards()
      } catch (error) {
        console.error('[MYSTORE] Error fetching notifications:', error)
      }
    },

    async markNotificationsRead(ids) {
      const unread = ids === 'all'
        ? this.notifications.filter(n => !n.readAt)
        : this.notifications.filter(n => ids.includes(n.id) && !n.readAt)
      if (!unread.length) return
      // Optimistic: the badge should not lag behind the click.
      const now = new Date().toISOString()
      unread.forEach(n => { n.readAt = now })
      this.notificationsUnread = Math.max(0, this.notificationsUnread - unread.length)
      try {
        const { markNotificationsRead } = useNotifications()
        const response = await markNotificationsRead(ids === 'all' ? { all: true } : { ids: unread.map(n => n.id) })
        this.notificationsUnread = response.unreadCount ?? this.notificationsUnread
      } catch (error) {
        console.error('[MYSTORE] Error marking notifications read:', error)
        this.fetchNotifications()
      }
    },

    /**
     * Poll for new notifications every 60 s while the tab is visible, and
     * straight away when it comes back. No push channel in v1.
     */
    startNotificationsPolling() {
      if (!import.meta.client || notificationsTimer) return
      this.fetchNotifications()
      notificationsTimer = setInterval(() => {
        if (!document.hidden) this.fetchNotifications()
      }, 60_000)
      document.addEventListener('visibilitychange', onNotificationsVisible)
    },

    stopNotificationsPolling() {
      clearInterval(notificationsTimer)
      notificationsTimer = null
      document.removeEventListener('visibilitychange', onNotificationsVisible)
      this.notifications = []
      this.notificationsUnread = 0
      this.notificationsTotal = 0
    },

    // ── End notification actions ────────────────────────────────────

    // ── RSS reader actions ──────────────────────────────────────────

    async fetchRssSubscriptions() {
      if (this.rssSubscriptionsLoading) return
      this.rssSubscriptionsLoading = true
      try {
        const { fetchSubscriptions } = useRssFeeds()
        const response = await fetchSubscriptions()
        this.rssSubscriptions = reconcileList(this.rssSubscriptions, response.subscriptions || [], { id: 'id' })
        this.rssTotalUnread = response.totalUnread ?? 0
        this.rssSubscriptionsLoaded = true
      } catch (error) {
        console.error('[MYSTORE] Error fetching RSS subscriptions:', error)
      } finally {
        this.rssSubscriptionsLoading = false
      }
    },

    /**
     * Switches the content area to a feed scope. Clicking the same scope again
     * toggles back to bookmarks, matching how selecting a board works.
     */
    async selectRssScope(scope) {
      if (this.rssScope === scope) {
        this.clearRss()
        return
      }

      // Bookmarks and feeds are different surfaces; leaving a board active
      // behind the reader would put the user somewhere unexpected on the way
      // back, and leaving type pills lit would light controls that do nothing.
      // Private is left the same way every other scope entry leaves it — a
      // stale `privateScope` would make the next library search ask for hidden
      // bookmarks as if the user were still inside the section.
      this.activeBoard = null
      this.typesFilter = []
      this.subTypesFilter = []
      this.todoFilter = null
      this.openedFilter = null
      this.privateScope = false

      this.rssScope = scope
      // The Unread scope *is* the unread filter — a stale per-feed toggle
      // would otherwise silently hide articles in the next feed opened.
      this.rssUnreadOnly = scope === 'unread'
      this.activeRssItem = null
      this.openView()
    },

    /** Ask for the open feed again, over the rows already shown. */
    loadRssItems() {
      return this.refreshView()
    },

    async loadMoreRssItems() {
      if (this.rssLoadingMore || this.rssAllLoaded || !this.rssCursor) return
      this.rssLoadingMore = true
      const run = view.run
      try {
        const { fetchItems } = useRssFeeds()
        const response = await fetchItems({
          subscriptionId: this.rssSubscriptionId,
          unreadOnly: this.rssUnreadOnly || this.rssScope === 'unread',
          cursor: this.rssCursor
        })
        // Another feed, or a refresh of all of this one, took over.
        if (run !== view.run) return
        // A page can come back empty while more remains — the server's cursor
        // counts rows scanned, not rows returned. Only a null cursor ends it.
        const known = new Set(this.rssItems.map(item => item.id))
        const fresh = (response.items || []).filter(item => !known.has(item.id))
        this.rssItems.push(...fresh)
        this.prefetchRssItemDetails(fresh)
        this.rssCursor = response.nextCursor || null
        this.rssAllLoaded = !response.nextCursor
      } catch (error) {
        console.error('[MYSTORE] Error loading more RSS items:', error)
      } finally {
        this.rssLoadingMore = false
      }
    },

    async setRssUnreadOnly(value) {
      if (this.rssUnreadOnly === value) return
      this.rssUnreadOnly = value
      await this.openView()
    },

    /**
     * Opens an article: fetches its full detail and marks it read.
     *
     * The row and the badge move before the request goes out and are put back
     * if it fails — the same optimistic contract bookmark edits use. An
     * already-read article is a no-op, so re-opening one cannot decrement the
     * counter twice.
     *
     * A detail that was prefetched is shown at once and fetched again behind it.
     */
    async openRssItem(item) {
      if (!item?.id) return

      const cached = this.rssItemDetails[item.id]
      this.activeRssItem = cached || null
      this.activeRssItemLoading = !cached
      openRssItemId = item.id

      const wasUnread = !item.isRead
      const previousTotal = this.rssTotalUnread

      if (wasUnread) this.applyRssReadState(item.id, item.feedId, true)

      try {
        const { fetchItem, markItemRead } = useRssFeeds()
        const response = await fetchItem(item.id)
        this.rssItemDetails[item.id] = response.item
        // Another article may have been opened, or the reader left, meanwhile.
        const stillOpen = openRssItemId === item.id && (cached ? this.activeRssItem : this.rssScope !== null)
        if (stillOpen && !isEqual(this.activeRssItem, response.item)) this.activeRssItem = response.item || null

        if (wasUnread) {
          const readResponse = await markItemRead(item.id)
          // The server's counter is authoritative; the optimistic decrement
          // was only there to make the badge feel instant.
          if (readResponse?.subscription) this.applyRssSubscription(readResponse.subscription)
        }
      } catch (error) {
        console.error('[MYSTORE] Error opening RSS item:', error)
        if (wasUnread) {
          this.applyRssReadState(item.id, item.feedId, false)
          this.rssTotalUnread = previousTotal
        }
      } finally {
        if (openRssItemId === item.id) this.activeRssItemLoading = false
      }
    },

    /** Flips one row's read flag without opening it; optimistic like the rest. */
    async setRssItemRead(itemId, isRead) {
      const item = this.rssItems.find(row => row.id === itemId)
      if (!item || item.isRead === isRead) return

      this.applyRssReadState(itemId, item.feedId, isRead)
      try {
        const { markItemRead, markItemUnread } = useRssFeeds()
        const response = await (isRead ? markItemRead : markItemUnread)(itemId)
        if (response?.subscription) this.applyRssSubscription(response.subscription)
      } catch (error) {
        console.error('[MYSTORE] Error setting RSS item read state:', error)
        this.applyRssReadState(itemId, item.feedId, !isRead)
      }
    },

    async markAllRssRead(subscriptionId = null) {
      const target = subscriptionId ?? this.rssSubscriptionId
      const targetFeedId = target
        ? this.rssSubscriptions.find(sub => sub.id === target)?.feed?.id
        : null

      const previousItems = this.rssItems.map(item => ({ ...item }))
      const previousSubscriptions = this.rssSubscriptions.map(sub => ({ ...sub }))

      this.rssItems.forEach(item => {
        if (!targetFeedId || item.feedId === targetFeedId) item.isRead = true
      })
      this.rssSubscriptions.forEach(sub => {
        if (!target || sub.id === target) sub.unreadCount = 0
      })
      this.recomputeRssTotalUnread()

      try {
        const { markAllRead } = useRssFeeds()
        const response = await markAllRead(target)
        ;(response.subscriptions || []).forEach(sub => this.applyRssSubscription(sub))
        // An unread-only list is empty by definition now.
        if (this.rssUnreadOnly || this.rssScope === 'unread') await this.loadRssItems()
      } catch (error) {
        console.error('[MYSTORE] Error marking all RSS read:', error)
        this.rssItems = previousItems
        this.rssSubscriptions = previousSubscriptions
        this.recomputeRssTotalUnread()
      }
    },

    async subscribeToRssFeed(url) {
      try {
        const { subscribeToFeed } = useRssFeeds()
        const response = await subscribeToFeed(url)
        if (response?.subscription) this.applyRssSubscription(response.subscription)
        // The first poll ran server-side, so there is already something to read.
        if (this.rssScope && this.rssScope !== 'digest') await this.loadRssItems()
        return response.subscription
      } catch (error) {
        console.error('[MYSTORE] Error subscribing to feed:', error)
        throw error
      }
    },

    async updateRssSubscription(subscriptionId, updates) {
      const { updateSubscription } = useRssFeeds()
      const response = await updateSubscription(subscriptionId, updates)
      if (response?.subscription) this.applyRssSubscription(response.subscription)
      return response.subscription
    },

    async unsubscribeFromRssFeed(subscriptionId) {
      const previousSubscriptions = this.rssSubscriptions.map(sub => ({ ...sub }))
      const feedId = this.rssSubscriptions.find(sub => sub.id === subscriptionId)?.feed?.id

      this.rssSubscriptions = this.rssSubscriptions.filter(sub => sub.id !== subscriptionId)
      if (feedId) this.rssItems = this.rssItems.filter(item => item.feedId !== feedId)
      this.recomputeRssTotalUnread()
      if (this.rssScope === subscriptionId) this.rssScope = 'all'

      try {
        const { unsubscribeFromFeed } = useRssFeeds()
        await unsubscribeFromFeed(subscriptionId)
        // The other feed views had its articles too.
        forgetViews()
        if (this.rssScope !== null) this.openView()
      } catch (error) {
        console.error('[MYSTORE] Error unsubscribing:', error)
        this.rssSubscriptions = previousSubscriptions
        this.recomputeRssTotalUnread()
      }
    },

    /**
     * Any bookmark-side action (board, type pill, tag, colour, search text, sort)
     * is a way back to the grid, which only mounts once rssScope is null. This
     * runs before the action's data lands, because the grid's unmount hook wipes
     * filteredSites — it has to be mounted first. Unlike clearRss() it does not
     * refetch: the caller is about to load its own results.
     */
    leaveReader() {
      if (this.rssScope === null) return
      this.rememberView()
      this.rssScope = null
      this.activeRssItem = null
      this.rssItems = []
      this.rssCursor = null
    },

    /** Returns to the bookmark grid without touching the feed data. */
    clearRss() {
      this.leaveReader()
      this.rssFilterText = ''
      this.openView()
    },

    // Internal helpers — not called from components.

    /**
     * Warms the detail cache for a page of rows so a click paints instantly.
     * Three in flight at a time keeps it from starving the click's own request.
     * Stops when the list has been replaced under it (loadRssItems empties the
     * cache, and a row no longer present is not worth fetching).
     */
    async prefetchRssItemDetails(rows) {
      if (import.meta.server) return
      const { fetchItem } = useRssFeeds()
      const queue = rows.filter(row => row?.id && !this.rssItemDetails[row.id])
      const worker = async () => {
        while (queue.length) {
          const row = queue.shift()
          if (!this.rssItems.some(item => item.id === row.id)) return
          if (this.rssItemDetails[row.id]) continue
          try {
            const response = await fetchItem(row.id)
            if (response?.item) this.rssItemDetails[row.id] = response.item
          } catch (error) {
            // Prefetch is best effort; the click path fetches on its own.
          }
        }
      }
      await Promise.all(Array.from({ length: 3 }, worker))
    },

    /** Moves a row's read flag and the matching badges together. */
    applyRssReadState(itemId, feedId, isRead) {
      const item = this.rssItems.find(row => row.id === itemId)
      if (item) item.isRead = isRead

      const subscription = this.rssSubscriptions.find(sub => sub.feed?.id === feedId)
      if (subscription) {
        subscription.unreadCount = Math.max(0, (subscription.unreadCount || 0) + (isRead ? -1 : 1))
      }
      this.recomputeRssTotalUnread()
    },

    applyRssSubscription(subscription) {
      if (!subscription?.id) return
      const index = this.rssSubscriptions.findIndex(sub => sub.id === subscription.id)
      if (index >= 0) {
        this.rssSubscriptions[index] = subscription
      } else {
        this.rssSubscriptions.push(subscription)
        this.rssSubscriptions.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      }
      this.recomputeRssTotalUnread()
    },

    recomputeRssTotalUnread() {
      this.rssTotalUnread = this.rssSubscriptions.reduce(
        (total, sub) => total + Math.max(0, sub.unreadCount || 0),
        0
      )
    },

    // ── End RSS reader actions ──────────────────────────────────────

    /** The modal's row, straight from Parse. Shared by hover and open. */
    queryModalWebsite(id) {
      const query = new Parse.Query(Websites);
      query.equalTo('objectId', id);
      // The modal is the one place the heavy per-row columns are wanted, and
      // it has to ask for all of them. `drawing` was already spelled out here;
      // `images` was not, so the carousel of a multi-image bookmark only ever
      // had its cover to show — every other picture the user had just
      // uploaded was excluded on the way in and could not be seen at all.
      const modalOnlyColumns = ['drawing', 'images', 'audioTranscript', 'appListing', 'recipe', 'product'];
      query.exclude(this.websiteColumnsToExclude.filter((column) => !modalOnlyColumns.includes(column)));
      return query.first();
    },

    /**
     * Start the modal's fetch while the pointer is still on the card, so the
     * full row is usually already in hand by the time it opens and the reader
     * never has to sit on the search excerpt.
     */
    prefetchWebsite(id) {
      if (!id || prefetchedWebsite?.objectId === id) return;
      // Errors are swallowed here on purpose: a prefetch nobody asked for must
      // not surface, and `fetchSingleWebsite` re-queries when it gets null.
      prefetchedWebsite = { objectId: id, promise: this.queryModalWebsite(id).catch(() => null) };
    },

    async fetchSingleWebsite(id) {
      // A note expanded from the composer is shown before its row exists.
      if (!id) return;
      try {
        if (location.hostname.includes("localhost")) log(`fetchSingleWebsite started for id ${id}`);

        const warm = prefetchedWebsite?.objectId === id ? prefetchedWebsite.promise : null;
        prefetchedWebsite = null;
        const object = (warm && await warm) || await this.queryModalWebsite(id);

        // this.webToShow = {...object.attributes};
        if(object != undefined) {

          if (location.hostname.includes("localhost")) {
            log("object: ", object);
            log("this.webToShow: ", this.webToShow)
          };

          // `siteBody` has to come through. `webToShow` starts life as a search
          // hit, whose body is only an excerpt — dropping the column here left
          // the reader rendering that excerpt and cutting the article off
          // mid-sentence. The row is already on the wire (siteBody is not in
          // `websiteColumnsToExclude`), so keeping it costs nothing, and a row
          // without the column simply leaves whatever we already had.
          const { OGImage, ...attributes } = object.attributes;
          Object.assign(this.webToShow, attributes);
          this.webToShow.objectId = object.id;
        }
      } catch (error) {
        log("error: ", error)
      }
    },

    async exportBookmarks() {
      // Function to fetch websites for the current user
      this.isExportingBookmarksLoading = true;

      async function fetchWebsitesForCurrentUser() {
        const Websites = Parse.Object.extend("websites");
        const query = new Parse.Query(Websites);
        query.equalTo('user', Parse.User.current());
        query.notEqualTo('isDeleted', true);
        query.limit(99999);
        const websites = await query.find();
        return websites;
      }

      // Function to generate bookmarks HTML
      function generateBookmarksHtml(websites) {
        let html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
                <!-- This is an automatically generated file.
                    It will be read and overwritten.
                    DO NOT EDIT! -->
                <META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
                <TITLE>Bookmarks</TITLE>
                <H1>Bookmarks</H1>
                <DL><p>
                `;

        websites.forEach((website) => {
          const title = website.get('siteTitle') || website.get('url');
          const url = website.get('url');

          if (website.get('type') === 'image' || !url) {
            return;
          }
          html += `<DT><A HREF="${url}" ADD_DATE="" LAST_MODIFIED="" ICON="">${title}</A>\n`;
        });

        html += `</DL><p>`;

        return html;
      }

      // Function to export websites as a bookmarking .html file
      async function exportWebsitesAsHtml() {
        const websites = await fetchWebsitesForCurrentUser();
        log("websites: ", websites.length);
        // return
        const bookmarksHtml = generateBookmarksHtml(websites);

        // Use FileSaver.js to save the bookmarks as a .html file
        const blob = new Blob([bookmarksHtml], { type: 'text/html;charset=utf-8' });
        const filename = 'bookmarks.html';
        const { default: FileSaver } = await import('file-saver');
        FileSaver.saveAs(blob, filename);
      }

      try {
        await exportWebsitesAsHtml();
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.bookmark.export_success') });
      } catch (error) {
        this.showAlert({ message: error.message, type: 'danger' });
        this.alert.type = 'warning';
      }
      this.isExportingBookmarksLoading = false;
      this.alert.show = true;
    },

    async saveUserDetails(field) {
      let oldValue = this.userInfo[field];

      // Check if value has changed and if it's more than 3 characters
      if (this.userInfo[field].length < 3) {
        this.userInfo[field] = Parse.User.current().get(field)
        return;
      }

      try {
        const user = Parse.User.current();
        user.set(field, this.userInfo[field]);
        await user.save();
        field = field.charAt(0).toUpperCase() + field.slice(1);
        this.alert.message = field == 'username' ? 'name' : field + ' saved!';
        this.alert.show = true;
      } catch (error) {
        this.alert.type = 'warning';
        this.alert.message = error.message;
        this.alert.show = true;
        log(oldValue);
        log(error);
      }
    },

    async deleteItems(ids) {
      // Snapshot the cards before they leave the arrays and the grid reflows.
      if (process.client) vaporize(ids.flatMap(id => [...document.querySelectorAll(`[id^="bookmarkCard-${id}"]`)]))
      const putBack = this.dropSites(ids);

      // TODO: call backend directly isntead of using qstash
      const deleteObjects = await $fetch('/api/qstash', {
        method: 'post',
        body: {
          data: ids,
          userId: Parse.User.current().id,
          topic: 'batch-delete'
        }
      }).catch((error) => log("error deleting 2: ", error))

      if (!deleteObjects?.success) {
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.import.error'), type: 'danger' });
        putBack();
      }
    },

    /**
     * Merge several image bookmarks into one multi-image bookmark.
     *
     * The first id given is the target and survives; the others are soft-deleted
     * to the 30-day trash, so a merge the user regrets is undone by restoring
     * them. Each image keeps the title, notes and tags of the bookmark it came
     * from — that is the per-image metadata the carousel shows.
     */
    async mergeImageBookmarks(ids) {
      if (!Array.isArray(ids) || ids.length < 2) return null;

      // Everything but the target leaves the grid immediately.
      const putBack = this.dropSites(ids.slice(1));

      try {
        const { backendFetch } = useBackendFetch();
        const response = await backendFetch('bookmarks/merge', { method: 'POST', body: { ids } });

        // Refetch the target so its new images array and cover are in hand
        // without waiting on the search-index write.
        await this.fetchSingleWebsite(response.targetId);

        this.showAlert({
          message: useNuxtApp().$i18n.t('bookmarks.merged', { count: response.imageCount }),
          type: 'success'
        });
        return response;
      } catch (error) {
        console.error('error merging bookmarks: ', error);
        putBack();
        this.showAlert({ message: useNuxtApp().$i18n.t('bookmarks.merge_failed'), type: 'danger' });
        return null;
      }
    },

    /** Bookmarks the user deleted. The backend purges them 30 days after deletion. */
    async fetchTrash() {
      this.trashLoading = true;
      try {
        const { backendFetch } = useBackendFetch();
        const response = await backendFetch('bookmarks/trash');
        this.trashedSites = response?.bookmarks || [];
      } catch (error) {
        log('error fetching trash: ', error);
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.trash_load_failed'), type: 'danger' });
      } finally {
        this.trashLoading = false;
      }
    },

    async restoreItems(ids) {
      const restoring = this.trashedSites.filter((site) => ids.includes(site.objectId));
      this.trashedSites = this.trashedSites.filter((site) => !ids.includes(site.objectId));

      try {
        const { backendFetch } = useBackendFetch();
        await backendFetch('bookmarks/restore', { method: 'POST', body: { ids } });

        // They count as new, so the refresh lists them before the search index does.
        allowItems(ids);
        restoring.forEach(noteAdded);
        this.refreshView();
      } catch (error) {
        log('error restoring: ', error);
        this.trashedSites = [...restoring, ...this.trashedSites];
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.trash_restore_failed'), type: 'danger' });
      }
    },

    async getBase64(file) {
      return new Promise((resolve, reject) => {
        var reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => {
          resolve(reader.result);
        };
        reader.onerror = (error) => {
          log('Error: ', error);
          reject(error);
        };
      });
    },

    startAuthFlow(){
      this.showAuthModal = true;
    },

    /**
     * Upload whatever was picked, dropped or pasted.
     *
     * The two kinds go to different endpoints and produce different numbers of
     * bookmarks: every picture in one pick becomes a single multi-image
     * bookmark, while each PDF is a document in its own right and gets its own
     * row. So the list is split first and the halves are uploaded in parallel —
     * dropping a paper and three screenshots together gives four bookmarks,
     * which is what that gesture means.
     */
    async uploadFilesToParse() {
      const picked = Array.from(this.filesToUpload || []);
      if (picked.length === 0) return { error: true, message: 'No file selected' };

      const { images, pdfs, audios, other } = splitByKind(picked);

      if (images.length === 0 && pdfs.length === 0 && audios.length === 0) {
        const message = unsupportedFileMessage(other);
        this.showAlert({ message, type: 'error', timeOnScreen: 8000 });
        this.filesToUpload = [];
        this.imageTags = [];
        this.fileUrl = '';
        return { error: true, message };
      }

      if (other.length > 0) {
        // Some of them were fine. Say what was left out and upload the rest.
        this.showAlert({ message: unsupportedFileMessage(other), type: 'info', timeOnScreen: 8000 });
      }

      // Read the tags before either upload clears them.
      const tags = [...(this.imageTags || [])];

      const results = await Promise.all([
        images.length > 0 ? this.uploadImagesToParse(images, tags) : null,
        pdfs.length > 0 ? this.uploadPdfsToParse(pdfs, tags) : null,
        audios.length > 0 ? this.uploadAudioToParse(audios, tags, this.audioMeta || {}) : null
      ]);

      this.filesToUpload = [];
      this.imageTags = [];
      this.audioMeta = null;
      this.fileUrl = '';

      const failed = results.find(result => result && result.error);
      if (failed) return failed;

      // Which placeholders the uploads went up as, so the composer can find
      // the rows they become and file them into a board.
      const customIds = results.flatMap(result => result?.customIds || []);
      return { error: false, message: 'File uploaded successfully', customIds };
    },

    async uploadImagesToParse(picked, tags = []) {
      let customId = this.generateCustomId();

      try {
        // Every picture the user chose becomes ONE bookmark with an images
        // array, not one bookmark each. The backend caps the count and makes
        // the first the cover.

        // HEIC and TIFF pass the picker's `image/*` filter and then draw
        // nothing in the grid. Re-encode what this browser can decode and
        // refuse the rest here, before a placeholder is ever shown — the
        // server checks again for anything that reaches it.
        const { accepted: files, rejected } = await toUploadableImages(picked);

        if (files.length === 0) {
          const message = unreadableImageMessage(rejected);
          this.showAlert({ message, type: 'error', timeOnScreen: 8000 });
          return { error: true, message };
        }
        if (rejected.length > 0) {
          // Some of them were fine. Say what was left out and upload the rest.
          this.showAlert({ message: unreadableImageMessage(rejected), type: 'info', timeOnScreen: 8000 });
        }

        const formData = new FormData()
        formData.append('endpoint', 'saveUserImage')
        for (const file of files) {
          formData.append('file', file, file.name)
        }
        // Only meaningful for a single upload — with several files the backend
        // takes each name from its own part.
        if (files.length === 1) {
          formData.append('fileName', files[0].name)
          formData.append('fileFormat', files[0].name.split('.').pop())
        }
        formData.append('tags', JSON.stringify(tags))
        formData.append('customId', customId)
        formData.append('userId', Parse.User.current().id)
        formData.append('savedFrom', 'website')
        this.addToFilteredSites({ customId, isPlaceholder: true});

        let savedImage = await $fetch('/api/callBackend', { method: 'post', body: formData, headers: { 'x-parse-session-token': Parse.User.current()?.getSessionToken() || '' } });

        log("savedImage: ", savedImage);

        // Two different failures wear two different shapes here. `success` is
        // only the proxy's transport flag; /saveUserImage answers its own
        // failures — an unreadable format, a file that would not save, a user
        // it could not find — with HTTP 200 and an `error` in the body. Reading
        // just `success` meant those reported as saved: no alert, and the
        // optimistic placeholder left sitting in the grid as a blank card for
        // the rest of the session, because the LiveQuery row that would have
        // replaced it was never created.
        const failure = savedImage?.success
          ? savedImage?.data?.error
          : (savedImage?.error || useNuxtApp().$i18n.t('alerts.import.error'));

        if (failure) {
          console.error('error uploading image: ', failure);
          this.showAlert({
            message: typeof failure === 'string' ? failure : useNuxtApp().$i18n.t('alerts.import.error'),
            type: 'error',
            timeOnScreen: 8000
          });
          this.removePlaceholder(customId);
          return { error: true, message: typeof failure === 'string' ? failure : 'Upload failed' }
        }

        return {error: false, message: 'File uploaded successfully', customIds: [customId]}
      } catch (error) {
        console.error("error uploading image: ", error);
        // The network dropped mid-upload. Same rule as a refused save: the card
        // that was standing in for it goes away rather than staying blank.
        this.removePlaceholder(customId);
        this.showAlert({
          message: error?.message || useNuxtApp().$i18n.t('alerts.import.error'),
          type: 'error',
          timeOnScreen: 8000
        });
        return { error: true, message: error.message }
      }
    },

    /**
     * One bookmark per PDF.
     *
     * Unlike pictures, PDFs are not grouped: each one is a document with its
     * own title, page count and cover, and there is no sensible way to show two
     * of them on one card. They upload in parallel, each behind its own
     * placeholder, so a slow 40MB paper does not hold up the three-page memo
     * next to it — and one failure only takes down its own card.
     */
    async uploadPdfsToParse(files, tags = []) {
      const uploads = files.map(async (file) => {
        const customId = this.generateCustomId();

        try {
          const formData = new FormData();
          formData.append('endpoint', 'saveUserPdf');
          formData.append('file', file, file.name);
          formData.append('fileName', file.name);
          formData.append('tags', JSON.stringify(tags));
          formData.append('customId', customId);
          formData.append('userId', Parse.User.current().id);
          formData.append('savedFrom', 'website');

          this.addToFilteredSites({ customId, isPlaceholder: true });

          const saved = await $fetch('/api/callBackend', { method: 'post', body: formData, headers: { 'x-parse-session-token': Parse.User.current()?.getSessionToken() || '' } });

          // Same two failure shapes as the image upload: `success` is only the
          // proxy's transport flag, and /saveUserPdf answers its own refusals —
          // a file that is not really a PDF, one over the size cap, a quota
          // that is spent — with HTTP 200 and an `error` in the body.
          const failure = saved?.success
            ? saved?.data?.error
            : (saved?.error || useNuxtApp().$i18n.t('alerts.import.error'));

          if (failure) {
            console.error('error uploading pdf: ', failure);
            this.removePlaceholder(customId);
            return { error: true, message: typeof failure === 'string' ? failure : 'Upload failed' };
          }

          return { error: false, message: 'PDF uploaded successfully', customId };
        } catch (error) {
          console.error('error uploading pdf: ', error);
          this.removePlaceholder(customId);
          return { error: true, message: error?.message || 'Upload failed' };
        }
      });

      const results = await Promise.all(uploads);
      const failed = results.find(result => result.error);

      if (failed) {
        this.showAlert({
          message: failed.message || useNuxtApp().$i18n.t('alerts.import.error'),
          type: 'error',
          timeOnScreen: 8000
        });
        return failed;
      }

      return { error: false, message: 'PDF uploaded successfully', customIds: results.map(result => result.customId) };
    },

    /**
     * One bookmark per recording.
     *
     * Same shape as the PDF upload and for the same reason: a recording has its
     * own title, its own length and its own transcript, and no card shows two of
     * them. They upload in parallel behind their own placeholders.
     *
     * `extra` is what the recorder knows and a picked file does not — the length
     * it just measured, the waveform it drew, and that this was recorded rather
     * than chosen. The server re-reads all of it for an upload that arrives
     * without them, so nothing here is load-bearing; it just saves an ffprobe.
     */
    async uploadAudioToParse(files, tags = [], extra = {}) {
      const uploads = Array.from(files).map(async (file) => {
        const customId = this.generateCustomId();

        try {
          const formData = new FormData();
          formData.append('endpoint', 'saveUserAudio');
          formData.append('file', file, file.name);
          formData.append('fileName', file.name);
          formData.append('tags', JSON.stringify(tags));
          formData.append('customId', customId);
          formData.append('userId', Parse.User.current().id);
          formData.append('savedFrom', 'website');
          if (Number.isFinite(extra.duration)) formData.append('duration', String(extra.duration));
          if (Array.isArray(extra.peaks) && extra.peaks.length) {
            formData.append('peaks', JSON.stringify(extra.peaks));
          }
          if (extra.isVoiceNote) formData.append('isVoiceNote', 'true');
          if (extra.title) formData.append('pageTitle', extra.title);

          this.addToFilteredSites({ customId, isPlaceholder: true });

          const saved = await $fetch('/api/callBackend', { method: 'post', body: formData, headers: { 'x-parse-session-token': Parse.User.current()?.getSessionToken() || '' } });

          // Same two failure shapes as the image and PDF uploads: `success` is
          // only the proxy's transport flag, and /saveUserAudio answers its own
          // refusals — a file that is not really audio, one over the size cap,
          // a quota that is spent — with HTTP 200 and an `error` in the body.
          const failure = saved?.success
            ? saved?.data?.error
            : (saved?.error || useNuxtApp().$i18n.t('alerts.import.error'));

          if (failure) {
            console.error('error uploading audio: ', failure);
            this.removePlaceholder(customId);
            return { error: true, message: typeof failure === 'string' ? failure : 'Upload failed' };
          }

          return { error: false, message: 'Audio uploaded successfully', customId };
        } catch (error) {
          console.error('error uploading audio: ', error);
          this.removePlaceholder(customId);
          return { error: true, message: error?.message || 'Upload failed' };
        }
      });

      const results = await Promise.all(uploads);
      const failed = results.find(result => result.error);

      if (failed) {
        this.showAlert({
          message: failed.message || useNuxtApp().$i18n.t('alerts.import.error'),
          type: 'error',
          timeOnScreen: 8000
        });
        return failed;
      }

      return { error: false, message: 'Audio uploaded successfully', customIds: results.map(result => result.customId) };
    },

    /**
     * Ask the server for a transcript of an audio bite that has none.
     *
     * The row is flipped to `pending` here as well as on the server, so the
     * badge changes under the reader's finger rather than after a round trip.
     */
    async requestTranscript(websiteId) {
      if (!websiteId) return { error: true };
      try {
        // An empty object rather than no body: the /api/v1 proxy reads the
        // body on every non-GET before it forwards, and a POST with none at
        // all fails there rather than at the backend.
        await $fetch(`/api/v1/bookmarks/${websiteId}/transcribe`, { method: 'POST', body: {} });
        if (this.webToShow?.objectId === websiteId) this.webToShow.transcriptStatus = 'pending';
        const card = this.filteredSites.find(site => site?.objectId === websiteId);
        if (card) card.transcriptStatus = 'pending';
        return { error: false };
      } catch (error) {
        // The monthly audio allowance, shared with article narration. Comes
        // back as the same `{errorType: 'UsageError'}` body the narration
        // routes use, and the upgrade sheet is the answer, not an error toast.
        if (error?.data?.errorType === 'UsageError' || error?.response?.status === 403) {
          this.showUpgradeModal = true;
          return { error: true, quota: true };
        }
        const message = error?.data?.statusMessage || error?.message
          || useNuxtApp().$i18n.t('website_modal.audio.failed');
        this.showAlert({ message, type: 'error', timeOnScreen: 8000 });
        return { error: true };
      }
    },

    async logout() {
      try {
        const router = useRouter();
        log("logout");
        const offline = useOffline();
        const unsent = offline.pending.value.length + offline.failed.value.length;
        if (unsent && !(await this.confirmAlert({
          message: useNuxtApp().$i18n.t('offline.logout_title', { count: unsent }),
          description: useNuxtApp().$i18n.t('offline.logout_description'),
          type: 'danger',
          confirmLabel: useNuxtApp().$i18n.t('offline.logout_confirm'),
          cancelLabel: useNuxtApp().$i18n.t('common.cancel'),
        }))) return;
        await offline.stop({ forget: true });
        // First, so a failure further down cannot leave a copy behind.
        clearViewCache();
        view.key = null;

        // Use the new auth logout endpoint that clears both Parse and API key cookies
        await $fetch('/api/auth/logout', { method: 'POST' });
        
        // Also logout from Parse client-side
        await Parse.User.logOut();
        this.currentUser = null;
        this.userId = '';
        this.stopNotificationsPolling();

        this.showAlert({ message: useNuxtApp().$i18n.t('navigation.logout_success') });

        // next tick function
        setTimeout(() => {
          router.replace({ path: '/'})
        }, 100)

        // location.reload();
        return
      } catch (error) {
        console.error('Logout error:', error);
        // Fallback: clear Parse session cookie manually (wb_api_key is httpOnly and cleared server-side)
        document.cookie = 'parse.session=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT;';
        this.handleParseError(error, 'logout(), myStore.js');
      }
    },

    removeRecentSearch(search){
      this.recentSearches = this.recentSearches.filter(item => item !== search);
      this.saveUserOptions('removeRecentSearch');
    },

    /** The #tags written into a note, or taken out of it, are the bookmark's own. */
    syncWrittenTags(site, column, value) {
      const isHtml = column === 'textNote';
      const other = isHtml ? referencesInText(site.get('siteNotes')) : referencesInHtml(site.get('textNote'));
      const elsewhere = other.filter(({ kind }) => kind === 'tag').map(({ id }) => id);
      const tags = site.get('tags');
      const next = tagsAfterEdit(tags, site.get(column), value, { isHtml, elsewhere });
      if (next === tags) return;
      site.set('tags', next);
      if (this.webToShow?.objectId === site.id) this.webToShow.tags = next;
    },

    async saveUpdatedSite(id, column, value) {
      try {
        const query = new Parse.Query(Websites);
        let site = await query.get(id);
        if (column === 'textNote' || column === 'siteNotes') this.syncWrittenTags(site, column, value);
        site.set(column, value);
        await site.save();
        // Keep the merge baseline in sync after a local save — of the note on
        // screen. A save flushed for the note just left (following a linked
        // note) lands after the switch and must not become the new note's.
        if (column === 'textNote' && id === this.webToShow?.objectId) {
          this.lastServerTextNote = value;
        }
      } catch (error) {
        console.error("error updating site: ", error);
      }
      return 'done'
    },

    toast(toast) {
      useNuxtApp().$i18n.toaster.show(toast.message, toast.options);
    },

    async fetchPinnedSites() {
      try {

        // check if on local storage
        // let storedPinnedData = localStorage.getItem('pinnedSites');

        // if (storedPinnedData) {
        //   storedPinnedData = JSON.parse(storedPinnedData)
        //   storedPinnedData = storedPinnedData.sort((a, b) => {
        //     return new Date(b.createdAt) - new Date(a.createdAt);
        //   })
        //   this.pinnedSites = storedPinnedData;
        // }

        // const query = new Parse.Query(Websites);
        // query.equalTo('user', Parse.User.current());
        // query.exclude(this.websiteColumnsToExclude);
        // query.equalTo('pinned', true);
        // query.limit(99999);
        // let pinnedSites = await query.find();
        // log('pinnedSites 1: ', pinnedSites)
        // log('pinnedSites 2: ', this.structureParseData(pinnedSites))
        // pinnedSites = this.structureParseData(pinnedSites);

        if (!Parse.User.current().id) return;
        let pinnedSites = await $fetch('/api/getPinnedSites', { method: 'post', body: { userId: Parse.User.current().id } });
        // TODO: fix structureParseData
        pinnedSites = this.structureParseData(pinnedSites);
        if (location.hostname.includes("localhost")) log('pinnedSites: ', pinnedSites)

        // save to local storage
        localStorage.setItem('pinnedSites', JSON.stringify(pinnedSites));

        pinnedSites = pinnedSites.sort((a, b) => {
          return new Date(b.createdAt) - new Date(a.createdAt);
        })

        this.pinnedSites = pinnedSites;
      } catch (error) {
        console.error("error fetching pinned sites: ", error);
        this.handleParseError(error, 'fetchPinnedSites(), myStore.js');
      }
    },

    structureParseData(array) {
      // return an array of objects with the attributes we need
      let structuredData = [];
      array.forEach((item) => {
        // for each item, iterate through the keys and add them to a new object
        let newObj = {};
        for (let key in item.attributes) {          // if (key === 'createdAt' || key === 'updatedAt') {
            newObj[key] = item.attributes[key];
        }
        newObj.objectId = item.id;

        structuredData.push(newObj);
      })
      return structuredData;
    },

    setRecentSearch(searchItem) {
      if (searchItem.length < 2 || searchItem == ' ') {
        return
      }

      const searchItemLower = searchItem.toLowerCase();

      // Remove any existing instances of the search term (case insensitive)
      this.recentSearches = this.recentSearches.filter((item) => {
        return item.toLowerCase() !== searchItemLower
      })

      // Add the new search term at the beginning
      this.recentSearches.unshift(searchItem);
      this.recentSearches = this.recentSearches.slice(0, 30);

      this.saveUserOptions('setRecentSearch');
    },

    removeFilter(filter){
      // Remove from typesFilter
      this.typesFilter = this.typesFilter.filter((item) => {
        return item.label !== filter.label
      })
      
      // Remove from subTypesFilter
      this.subTypesFilter = this.subTypesFilter.filter((item) => {
        return item.label !== filter.label
      })

      this.searchSites(this.searchValue);
    },

    setSelectedTag(tag) {
      if (this.selectedTags.includes(tag.toLowerCase())) {
        // remove tag from selectedTags
        this.selectedTags = this.selectedTags.filter((selectedTag) => {
          return selectedTag.toLowerCase() !== tag.toLowerCase()
        })
        // set all selected tags to lower case
        this.selectedTags = this.selectedTags.map((selectedTag) => selectedTag.toLowerCase())
      } else {
        this.selectedTags.push(tag.toLowerCase())
      }

      this.searchSites(this.searchValue);
      // this.fetchFilteredSites()
    },

    removeSelectedFilter(filter) {
      if (this.selectedTags.includes(tag.toLowerCase())) {
        // remove tag from selectedTags
        this.selectedTags = this.selectedTags.filter((selectedTag) => {
          return selectedTag.toLowerCase() !== tag.toLowerCase()
        })
        // set all selected tags to lower case
        this.selectedTags = this.selectedTags.map((selectedTag) => selectedTag.toLowerCase())
      } else {
        this.selectedTags.push(tag.toLowerCase())
      }

      this.searchSites(this.searchValue);
      // this.fetchFilteredSites()
    },

    sortSites(order){
      if (order === 'newFirst') {
        log("new first");
        this.filteredSites = this.filteredSites.sort((a, b) => {
          return new Date(b.createdAt) - new Date(a.createdAt);
        })

      } else if (order === 'oldFirst') {
        this.filteredSites = this.filteredSites.sort((a, b) => {
          return new Date(a.createdAt) - new Date(b.createdAt);
        })
      }
    },

    /** One search request. Resolves to `{ search: { hits } }`, or to nothing when it failed. */
    async search({ filters = '', page = 0, hitsPerPage = this.hitsPerPage } = {}) {
      this.isSearching = true;
      const searchTerm = this.searchValue;

      // Not needed for the search itself: the API goes by the credentials. On a
      // first load with only the cookie, Parse has no user yet.
      const userId = Parse.User.current()?.id

      let performanceStartTime = performance.now()

      try{
        // Use the new backend fetch wrapper that automatically adds API key
        const { backendFetch } = useBackendFetch();
        let searchResults = await backendFetch('search', {
          method: 'post',
          body: {
            userId: userId,
            query: searchTerm,
            useEmbeddings: this.useEmbeddings,
            orderBy: this.userOptions.orderBy,
            page,
            hitsPerPage,
            filters: filters,
            // The Private section, and nothing else, asks for hidden bookmarks.
            // Every other search leaves this off and the backend excludes them.
            hiddenOnly: this.privateScope
          }
        })

      // Log performance metrics
        const performanceEndTime = performance.now()
        log('Search Performance store:', {
          status: 'success',
          duration: performanceEndTime - performanceStartTime
        })

        log('searchResults 0: ', searchResults)
        return normalizeSearchResponse(searchResults);
      } catch (error) {
        console.error("error fetching search results: ", error);
        this.handleParseError(error, 'searchSites(), myStore.js');
      } finally {
        this.isSearching = false;
        setTimeout(() => {
          try {
            if(Boolean(searchTerm)) trackEvent('Search', { props: { userId, semanticSearch: this.useEmbeddings } });
          } catch (error) {
            console.error("error tracking search event: ", error);
          }
        }, 0);
      }
    },

    async searchSites(searchTerm = '') {
      this.leaveReader()
      // On a board the text narrows the cards already there, without a request.
      if (this.activeBoard) {
        const board = this.activeBoard
        Fuse ??= (await import('fuse.js')).default
        if (this.activeBoard !== board) return
        const sites = this.viewSites()
        view.boardSearch = searchTerm.trim()
        this.setViewSites(sites)
        return
      }

      const debouncedSetRecentSearch = this.createDebounce();
      // Recent searches are kept in localStorage and shown on the empty
      // search screen, so a term typed inside the Private section would put
      // what the user was looking for in front of the next person to open a
      // tab — the one thing the section exists to avoid.
      if (!this.privateScope && !searchTerm.startsWith('color:') && searchTerm.slice(6).length > 3) {
        debouncedSetRecentSearch(() => this.setRecentSearch(searchTerm), 700);
      }

      await this.openView()
    },

    /**
     * Write some columns of one bookmark and show them at once, wherever it is on screen. `undefined`
     * clears a column. A write the server refuses is put back, and the error thrown on.
     */
    async saveSiteFields(id, fields) {
      const copies = [...new Set([...this.viewSites(), ...this.filteredSites, ...this.pinnedSites, this.webToShow, this.reminderSite])]
        .filter(site => site?.objectId === id)
      const before = copies.map(site => Object.fromEntries(Object.keys(fields).map(key => [key, site[key]])))
      copies.forEach(site => Object.assign(site, fields))
      noteChanged(id, fields)
      // It may have stopped matching the filter that lists it: a to-do ticked off under "To do".
      const [name, listed] = [this.viewName, this.viewSites()]
      const stays = listed.filter(site => site.objectId !== id || matchesState(site, this.stateFilter))
      if (stays.length < listed.length) this.setViewSites(stays)

      const row = Websites.createWithoutData(id)
      try {
        for (const [key, value] of Object.entries(fields)) value === undefined ? row.unset(key) : row.set(key, value)
        await row.save()
        copies.forEach(site => { site.updatedAt = row.updatedAt })
      } catch (error) {
        row.revert() // or the next save of this bookmark would send it again
        noteChanged(id, null)
        copies.forEach((site, index) => Object.assign(site, before[index]))
        if (stays.length < listed.length && this.viewName === name) this.setViewSites(listed)
        throw error
      }
    },

    /** Mark a bookmark `'todo'` or `'done'`, or take it off the to-dos with null. */
    async setTodoStatus(site, status) {
      const { $i18n } = useNuxtApp()
      try {
        this.showAlert({ message: $i18n.t(`todos.saved.${status ?? 'none'}`) })
        await this.saveSiteFields(site.objectId, {
          todoStatus: status ?? undefined,
          // The server drops the reminder of anything that is not to do; so does the screen.
          ...(status === 'todo' ? {} : { remindAt: undefined, remindVia: undefined })
        })
      } catch (error) {
        console.error('error setting the to-do status: ', error)
        this.showAlert({ message: $i18n.t('todos.save_error'), type: 'danger' })
      }
    },

    /** Remind of a bookmark at a time, by `'email'` or `'notification'`; `at` null takes the reminder off. Resolves to whether it was saved. */
    async setReminder(site, at, via) {
      const { $i18n } = useNuxtApp()
      try {
        await this.saveSiteFields(site.objectId, at
          ? { todoStatus: 'todo', remindAt: at, remindVia: via }
          : { remindAt: undefined, remindVia: undefined })
        this.showAlert({
          message: at
            ? $i18n.t('todos.reminder.saved', { when: at.toLocaleString($i18n.locale.value, { dateStyle: 'medium', timeStyle: 'short' }) })
            : $i18n.t('todos.reminder.removed')
        })
        return true
      } catch (error) {
        console.error('error setting the reminder: ', error)
        this.showAlert({ message: $i18n.t('todos.save_error'), type: 'danger' })
        return false
      }
    },

    /**
     * `openedAt` is what the opened filter and "what did I open this week" are answered from, here and in
     * the apps. At most once an hour: paging through with the arrows is not ten reads, and every save is
     * sent to the user's other open devices.
     */
    markOpened(site) {
      if (!site?.objectId) return
      const last = site.openedAt?.iso ?? site.openedAt
      if (last && Date.now() - new Date(last).getTime() < 60 * 60 * 1000) return
      site.openedAt = new Date()
      noteChanged(site.objectId, { openedAt: site.openedAt })
      this.saveUpdatedSite(site.objectId, 'openedAt', site.openedAt)
    },

    generateCustomId(){
      let customId = '';
      let possibleCharacters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

      for (let i = 0; i < 8; i++) {
        customId += possibleCharacters.charAt(Math.floor(Math.random() * possibleCharacters.length));
      }

      return customId;
    },

    showAlert(message = {}) {
      const defaults = {
        message: '',
        show: true,
        permanent: false,
        type: 'info',
        description: '',
        title: '',
        loader: false,
        timeOnScreen: 5000,
        onClickFunction: null,
        position: 'top-center',
        showCloseButton: true,
        confirm: null
      };

      const alertConfig = { ...defaults, ...message };
      Object.assign(this.alert, alertConfig);
    },

    /**
     * An alert with a confirm/cancel pair, resolving to the user's answer.
     * Dismissing it (close button, Escape) resolves false, so an awaiting
     * caller can never be left hanging.
     */
    confirmAlert({ confirmLabel, cancelLabel, ...message } = {}) {
      return new Promise(resolve => {
        this.showAlert({
          ...message,
          permanent: true,
          showCloseButton: false,
          confirm: { confirmLabel, cancelLabel, resolve }
        });
      });
    },

    /**
     * Take one optimistic placeholder back out after its save failed.
     *
     * Only this save's: an earlier version also required `site.url != undefined`,
     * which matched every other in-flight placeholder — they all have no url —
     * and wiped them out of the grid along with it.
     */
    removePlaceholder(customId){
      if (!customId) return;
      this.setViewSites(this.viewSites().filter(
        (site) => !(site.isPlaceholder && site.customId == customId)
      ));
    },

    addToFilteredSites(website){
      // A bookmark saved while the Private section is open is an ordinary
      // library bookmark — it belongs to the grid the user will come back to,
      // not to the one they're looking at.
      if (this.privateScope) return;
      if (!website.isPlaceholder) noteAdded(website);
      // The feed reader has the screen; the grid asks for its cards on the way back.
      if (this.rssScope !== null) return;

      let clonedSites = [...this.viewSites()]

      // When the real bookmark arrives (via LiveQuery), replace the optimistic
      // placeholder that shares its customId instead of stacking a duplicate.
      if (!website.isPlaceholder && website.customId) {
        clonedSites = clonedSites.filter(
          (site) => !(site.isPlaceholder && site.customId == website.customId)
        );
      }

      // Never add the same bookmark twice (e.g. LiveQuery 'create' firing after
      // a refetch already included the new object).
      if (website.objectId && clonedSites.some((site) => site.objectId == website.objectId)) {
        this.setViewSites(clonedSites);
        return;
      }

      // The grid is newest-first unless the user chose otherwise, so a new
      // card (placeholder or the real row replacing it) belongs at the top.
      if (this.userOptions?.orderBy === 'oldFirst') clonedSites.push(website);
      else clonedSites.unshift(website);

      this.setViewSites(clonedSites);
    },

    /** A bookmark that was just made, here or on another device. */
    addLiveBookmark(website) {
      const boardId = this.activeBoard?.id;
      // On a board, only this tab's own saves (their placeholders are on
      // the grid) go up at once; anything saved elsewhere waits until it
      // is in the board. Leaving the board reloads the library with it.
      const ownSave = website.customId && this.filteredSites.some(site => site.isPlaceholder && site.customId == website.customId);
      if (boardId && !ownSave) this.addLiveBookmarkIfInBoard(boardId, website);
      else this.addToFilteredSites(website);
    },

    /** Shows a bookmark as it is now, wherever its card is on screen. */
    replaceSite(id, website) {
      // Usually one list; two while text typed on a board narrows its cards.
      for (const sites of [this.filteredSites, this.activeBoardBookmarks]) {
        const index = sites.findIndex(site => site.objectId === id)
        if (index === -1) continue
        const { _boardMembership } = sites[index]
        sites[index] = { ...website, ...(_boardMembership && { _boardMembership }) }
      }
    },

    // ── Offline ─────────────────────────────────────────────────────
    //
    // Requests are answered on this device while the server is out of reach
    // (see `useOffline`), so nothing else here has to know. Only what the live
    // connection would have announced has to be shown by hand.

    /** The offline copy takes what the live connection brought. */
    keepOffline(object) {
      // `toJSON` is the row as Parse's REST API sends it, which is how the copy keeps it.
      useOffline().connection.live(object.toJSON(), this.websiteColumnsToExclude)
        .catch((error) => console.warn('[store] offline copy not updated:', error));
    },

    showOfflineChange({ added = [], updated = [], renamed, returned }) {
      for (const row of added) this.addLiveBookmark(toHit(row));
      for (const row of updated) this.replaceSite(row.objectId, toHit(row));
      if (renamed && typeof renamed.to === 'string') {
        const { from, to } = renamed;
        const row = useOffline().connection.library?.rows.get(to);
        if (row) this.replaceSite(from, toHit(row));
        if (row) noteAdded(toHit(row));
        // The detail view keeps the old id: it is what its editor is keyed on,
        // and requests that carry it are sent with the new one.
        if (this.activeBoard?.id === from) {
          this.activeBoard = { ...this.activeBoard, id: to };
          view.name = this.viewName;
          view.key = this.viewKey();
        }
        for (const board of this.boards) {
          if (board.id === from) board.id = to;
          if (board.parentId === from) board.parentId = to;
          if (board.path?.includes(from)) board.path = board.path.map(id => (id === from ? to : id));
        }
      }
      if (returned) this.refreshOnReturn();
    },

    // ── End of offline ──────────────────────────────────────────────

    /**
     * A bookmark saved elsewhere while a board is open. The device that saved
     * it files it into a board a moment after its row exists, so ask twice.
     * ponytail: a board that gets it later (an automation after enrichment)
     * shows it on the next load; a live pulse for the owner's boards would
     * cover that.
     */
    async addLiveBookmarkIfInBoard(boardId, website) {
      for (const delay of [2000, 6000]) {
        await new Promise(resolve => setTimeout(resolve, delay));
        if (this.activeBoard?.id !== boardId) return;
        try {
          const { boards = [] } = await useBoards().getBoardsForBookmark(website.objectId);
          if (this.activeBoard?.id !== boardId) return;
          if (boards.some(board => board.id === boardId)) return this.addToFilteredSites(website);
        } catch (error) {
          // The next try is the retry.
        }
      }
    },

    isUrl(url){
      let urlRegex = new RegExp(
        "^(https?:\\/\\/)?" + // protocol
        "((([a-z\\d]([a-z\\d-]*[a-z\\d])*)\\.)+[a-z]{2,}|" + // domain name
        "((\\d{1,3}\\.){3}\\d{1,3}))" + // OR ip (v4) address
        "(\\:\\d+)?(\\/[-a-z\\d%_.~+]*)*" + // port and path
        "(\\?[;&a-z\\d%_.~+=-]*)?" + // query string
        "(\\#[-a-z\\d_]*)?$",
        "i"
      );

      return urlRegex.test(url) && url.length > 3;
    },

    async canSaveNewBookmark(showAlert = true){
      try {
        // One request for the live quota, resolved server-side against the
        // plan. This replaces fetching the user with `currentPlan` included and
        // subtracting a limit column from a usage column here.
        const entitlements = await this.fetchEntitlements();

        // Fail open when the reading is unavailable rather than blocking a save
        // on a network hiccup.
        if (!entitlements?.usage?.bookmarks) return true;

        if(entitlements.usage.bookmarks.exceeded){
          if(showAlert){
            // TODO: Translate alerts.limit_description.one and alerts.limit_description.two
            this.showAlert({
                message: `${useNuxtApp().$i18n.t('common.upgrade')} ${useNuxtApp().$i18n.t('alerts.bookmark.limit_description.other')}`,
                description: useNuxtApp().$i18n.t('alerts.bookmark.limit_reached'),
                onClickFunction: () => { this.showUpgradeModal = true;},
                permanent: true,
                // type: 'primary'
            });
            this.showPopoverMessage = true;
          }
          return false;
        } else {
          return true;
        }
      } catch (error) {
        console.error("Error checking bookmark limit:", error);
        // If there's an error, allow saving to prevent blocking the user
        return true;
      }
    },

    /**
     * The bookmark this user already has at `url`, or null.
     *
     * Runs before every save (see `saveBookmark`) so a duplicate can be
     * confirmed rather than silently created. A failed lookup returns null:
     * never block a save because the check itself broke.
     */
    /**
     * The id of a bookmark saved moments ago, from the customId its placeholder
     * went up with.
     *
     * A link is saved through a queue and a file through an upload that answers
     * before its row is final, so neither hands back an id to add to a board.
     * The card arriving over LiveQuery is the quick answer; asking Parse is the
     * slow one, on a widening schedule — the same one the native app uses.
     */
    async bookmarkIdForCustomId(customId) {
      if (!customId) return null;
      const delays = [0, 1000, 2000, 4000, 8000, 15000, 25000, 40000];
      for (const delay of delays) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));

        const card = this.filteredSites.find(site => site?.customId === customId && site?.objectId && !site?.isPlaceholder);
        if (card) return card.objectId;

        try {
          const currentUser = Parse.User.current();
          if (!currentUser) return null;
          const query = new Parse.Query(Websites);
          query.equalTo('user', currentUser);
          query.equalTo('customId', customId);
          query.select('customId');
          const row = await query.first();
          if (row) return row.id;
        } catch (error) {
          // The next poll is the retry.
        }
      }
      return null;
    },

    /**
     * Put what was just saved into a board. Not awaited by callers: a link or
     * a file has no id until the queue or the upload has written its row, so
     * those come as the customIds their placeholders went up with.
     */
    async fileIntoBoard(board, { customIds = [], objectIds = [] } = {}) {
      const t = useNuxtApp().$i18n.t;
      try {
        const found = await Promise.all(customIds.map(customId => this.bookmarkIdForCustomId(customId)));
        const ids = [...new Set([...objectIds, ...found].filter(Boolean))];
        if (!ids.length) throw new Error('saved bookmarks not found');

        const { created } = await useBoards().addBookmarksToBoard(board.id, ids);
        const inSidebar = this.boards.find(b => b.id === board.id);
        if (inSidebar && created) inSidebar.bookmarkCount = (inSidebar.bookmarkCount ?? 0) + created;
        this.showAlert({ message: t('bookmarks.compose.saved_to_board', { board: mdEscape(board.name) }) });
      } catch (error) {
        console.error('[store] filing into a board failed: ', error);
        this.showAlert({ message: t('bookmarks.compose.board_failed', { board: mdEscape(board.name) }), type: 'danger' });
      }
    },

    async findSavedBookmarkByUrl(url) {
      try {
        const currentUser = Parse.User.current();
        const variants = bookmarkUrlVariants(url);
        if (!currentUser || variants.length === 0) return null;

        const query = new Parse.Query(Websites);
        query.equalTo('user', currentUser);
        query.containedIn('url', variants);
        // A bookmark in the trash isn't "already saved".
        query.notEqualTo('isDeleted', true);
        query.select('url', 'siteTitle', 'type');
        return await query.first();
      } catch (error) {
        console.error('error checking for an existing bookmark: ', error);
        return null;
      }
    },

    async saveBookmark(toSave = { url: '', savedFrom: 'website', mediaBookmark: null, type: 'website' }){

      if (location.hostname.includes("localhost")) log("toSave: ", toSave);

      let savedFrom = toSave.savedFrom ? toSave.savedFrom : 'website';
      let type = toSave.type ? toSave.type : 'website';
      let mediaBookmark = toSave.mediaBookmark ? toSave.mediaBookmark : null;
      let url = toSave.url ? toSave.url : '';
      // Websites take their tags on the way in; the save route files them on
      // the row it writes. A movie or game's route does not, so the composer
      // sets those afterwards (see `bookmarkIdForCustomId`).
      let tags = Array.isArray(toSave.tags) ? toSave.tags : [];
      // A note written beside the link; the save route files it as `siteNotes`.
      const siteNotes = typeof toSave.siteNotes === 'string' ? toSave.siteNotes.trim() : '';

      switch (type) {
        case 'book':
          if (!/^\/(works\/OL\d+W|manga\/[1-9]\d*)$/.test(mediaBookmark?.key || '')) return { success: false };
          url = (mediaBookmark.source === 'anilist' ? 'https://anilist.co' : 'https://openlibrary.org') + mediaBookmark.key;
          break;
        case 'movie':
          url = 'https://www.themoviedb.org/movie/' + mediaBookmark.id;
          break;
        case 'game':
          url = 'https://www.igdb.com/games/' + mediaBookmark.slug;
          break;
        default:
          break;
      }

      // Placeholder goes in before any round trip so the card shows at once.
      const customId = this.generateCustomId();
      this.addToFilteredSites({ customId, isPlaceholder: true });

      // Ask before saving something the user already has. Done here rather than
      // in each caller (top bar paste, new-bookmark modal, media picker) so
      // every save surface goes through it.
      const existingBookmark = await this.findSavedBookmarkByUrl(url);
      if (existingBookmark) {
        const t = useNuxtApp().$i18n.t;
        // The alert renders `description` with v-html and this is a scraped
        // page title, so it gets escaped rather than trusted.
        const existingTitle = String(existingBookmark.get('siteTitle') || existingBookmark.get('url') || '');
        const saveAnyway = await this.confirmAlert({
          message: t('alerts.bookmark.duplicate'),
          description: existingTitle.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
          type: 'info',
          confirmLabel: t('alerts.bookmark.duplicate_confirm'),
          cancelLabel: t('alerts.bookmark.duplicate_cancel'),
        });
        if (!saveAnyway) {
          this.removePlaceholder(customId);
          return false;
        }
      }

      let canSave = await this.canSaveNewBookmark(true)
      log("canSave: ", canSave);

      if(!canSave) {
        this.removePlaceholder(customId);
        return false;
      }

      try {

        let objToSave = {
          url,
          type,
          customId,
          savedFrom,
          mediaBookmark,
          tags,
          ...(siteNotes ? { siteNotes } : {}),
          fromCache: false,
          // fromCache: true,
          userId: Parse.User.current().id,
          geoLocation: this.geoLocation,
        }

        let sendToQstash = await $fetch('/api/qstash', {
          method: 'post',
          body: {
            data: objToSave,
            userId: Parse.User.current().id,
            topic: 'website-save-requests',
            // queueName: 'saveBookmark'
          }
        })

        if (sendToQstash.success) {
          this.showAlert({ message: useNuxtApp().$i18n.t('alerts.bookmark.save_success') })
        }else{
          this.removePlaceholder(customId);
          console.error("error saving bookmark 1: ", objToSave);
          console.error("error saving bookmark 2: ", sendToQstash);
          this.alert.show = false;
        }

        // The row does not exist yet — the queue writes it — so the
        // placeholder's customId is the only handle the caller can have on it.
        return { ...sendToQstash, customId };
      } catch (error) {
        this.removePlaceholder(customId);
        console.error("error saving bookmark 2: ", error);
        this.showAlert({ message: error?.message || String(error), type: 'error', timeOnScreen: 10000 })
        return {success: false, error}
      }
    },

    async saveTextNote(toSave = { textNote: '', tags: [],  savedFrom: 'website' }){
      if (toSave.textNote == '') return

      let textNote = toSave.textNote ? toSave.textNote : this.textNoteContent;
      let savedFrom = toSave.savedFrom ? toSave.savedFrom : 'website';
      let tags = toSave.tags ? toSave.tags : [];

      let noteToSave = {
        textNote: textNote,
        tags: tags,
        savedFrom: savedFrom,
        userId: Parse.User.current().id,
      };

      try {
        let savedNote = await $fetch('/api/saveTextNote', { method: 'post', body: { noteToSave } })
        return savedNote;
      } catch (error) {
        console.error("error saving note: ", error);
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.bookmark.save_error_note'), type: 'danger' })
        return 'Error'
      }
    },

    /**
     * Create (no `id`) or edit (`id`) a recipe row by hand. A new one puts a
     * placeholder card in the grid first, then the backend writes the row and
     * the placeholder reconciles by `customId`. Returns the backend's
     * `{ success, id }`, with `customId` on a create, or `{ success: false }`.
     */
    async saveRecipe(toSave = { recipe: null, tags: [], savedFrom: 'website', id: '' }) {
      const t = useNuxtApp().$i18n.t;
      if (!toSave.recipe) return { success: false };

      const isNew = !toSave.id;
      let customId = '';
      if (isNew) {
        customId = this.generateCustomId();
        this.addToFilteredSites({ customId, isPlaceholder: true });
        if (!(await this.canSaveNewBookmark(true))) {
          this.removePlaceholder(customId);
          return { success: false };
        }
      }

      try {
        const recipeToSave = {
          recipe: toSave.recipe,
          tags: Array.isArray(toSave.tags) ? toSave.tags : [],
          savedFrom: toSave.savedFrom || 'website',
          userId: Parse.User.current().id,
          ...(isNew ? { customId } : { id: toSave.id }),
        };
        const saved = await $fetch('/api/saveRecipe', { method: 'post', body: { recipeToSave } });
        if (!saved?.success) throw new Error(saved?.error?.message || 'saveRecipe failed');
        return { ...saved, customId };
      } catch (error) {
        console.error('error saving recipe: ', error);
        if (isNew) this.removePlaceholder(customId);
        this.showAlert({ message: t('recipe.save_error'), type: 'danger' });
        return { success: false };
      }
    },

    /**
     * Create a drawing row. The counterpart of saveTextNote: a drawing is authored
     * in-app, so there is no URL to enrich and nothing to enqueue — the route writes
     * the row and the afterSave trigger handles indexing from there.
     *
     * `drawing` must already be dehydrated (image assets pointing at the bucket);
     * QuickDrawCanvas.commit() is what produces that form along with the thumbnail.
     */
    async saveDrawing(toSave = { drawing: null, siteTitle: '', tags: [], thumbnailUrl: null, savedFrom: 'website' }) {
      if (!toSave.drawing) return 'Error'

      let drawingToSave = {
        drawing: toSave.drawing,
        siteTitle: toSave.siteTitle || 'Drawing',
        tags: toSave.tags || [],
        thumbnailUrl: toSave.thumbnailUrl || null,
        customId: toSave.customId || this.generateCustomId(),
        savedFrom: toSave.savedFrom || 'website',
        userId: Parse.User.current().id,
      };

      try {
        return await $fetch('/api/saveDrawing', { method: 'post', body: { drawingToSave } })
      } catch (error) {
        console.error("error saving drawing: ", error);
        this.showAlert({ message: useNuxtApp().$i18n.t('alerts.core_store.drawing_save_error'), type: 'danger' })
        return 'Error'
      }
    },

    /** Autosave a snapshot onto an existing drawing row. */
    async updateDrawing(websiteId, drawing, thumbnailUrl) {
      if (!websiteId || !drawing) return 'Error'

      try {
        return await $fetch('/api/updateDrawing', {
          method: 'post',
          body: { websiteId, drawing, thumbnailUrl: thumbnailUrl || null },
        })
      } catch (error) {
        console.error("error updating drawing: ", error);
        return 'Error'
      }
    },

    getDate(date, options) {
      try {
        let showYear = options && options.showYear ? options.showYear : true;
        let isUnixTime = options && options.isUnixTime;

        let dateOptions = showYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' };

        if (isUnixTime) date = date * 1000;


        return new Date(date).toLocaleDateString(useNuxtApp().$i18n.locale.value, dateOptions);
      } catch (error) {
        log("error getting date: ", error);
        return 'Unknown'
      }
    },

    toLocaleDate(date, options) {
      let isUnixTime;
      if (options) {
        isUnixTime = options.isUnixTime ? options.isUnixTime : false;

        if (isUnixTime) date = date * 1000;
      }

      return new Date(date).toLocaleDateString();
    },

    validateUrl(url) {
      url = url.trim();

      try {
        url = new URL(url);
        return url.protocol === "http:" || url.protocol === "https:";
      } catch (_) {
          return false;
      }
    },

    // validateUrl(url) {
    //   url = url.trim();

    //   const pattern = /^(https?:\/\/(?:www\.|(?!www))[a-zA-Z0-9][a-zA-Z0-9-]+[a-zA-Z0-9]\.[^\s]{2,}|www\.[a-zA-Z0-9][a-zA-Z0-9-]+[a-zA-Z0-9]\.[^\s]{2,}|https?:\/\/(?:www\.|(?!www))[a-zA-Z0-9]+\.[^\s]{2,}|www\.[a-zA-Z0-9]+\.[^\s]{2,})$/gi;
    //   const regex = new RegExp(pattern);
    //   return regex.test(url);
    // },

    async checkStripeStatus(){
      const parseOperationsStart = performance.now()

      try {
        const response = await $fetch('/api/checkStripeStatus', {
          method: 'POST',
          body: {
            userId: Parse.User.current().id,
            email: Parse.User.current().get('email')
          }
        });

        // log('response: ', response)

        if (response.error) {
          console.error('Error checking Stripe status:', response.error);
          return false;
        }

        return response;
      } catch (error) {
        console.error('Error checking Stripe status:', error);
        return false;
      } finally {
        log('[MYSTORE] checkStripeStatus: ', performance.now() - parseOperationsStart, 'ms')
      }
    },


    /** /app is opening for `userId`: whoever was here before, however they signed out, has left nothing. */
    startFor(userId) {
      if (liveUserId && liveUserId !== userId) this.forgetUserData();
      removeOldCopies();
      const offline = useOffline();
      if (userId) offline.start(userId);
      stopListening ||= offline.listen((change) => this.showOfflineChange(change));
    },

    /** /app is closing: keep a copy of its view, and open it afresh next time. */
    resetInitialization() {
      // Every sign-out leaves /app, after Parse has dropped its user.
      if (!Parse.User.current()) return this.forgetUserData();
      this.rememberView();
      view.name = null;
      view.run++; // an answer still on its way has nowhere to go
      this._ssrHydrated = false;
      this.scrolledToBottom = false;
    },

    /**
     * /app is on screen. What the server rendered is refreshed at once: the
     * page can come off a cache minutes after it was built. A page without it
     * opens its view, unless the URL's scope already has.
     */
    async initialFetch() {
      if (this._ssrHydrated) {
        this._ssrHydrated = false;
        view.name = this.viewName;
        view.key = this.viewKey();
        await this.refreshView();
      } else if (view.name === null) {
        await this.openView();
      }

      try {
        trackEvent('AppAccessed', { props: { userId: Parse.User.current()?.id } });
      } catch {}
    },

    signInWithApple(clientId = 'io.webbites.web'){
      try{
        this.loadingSignInWithApple = true;
        
        // Generate a random state for CSRF protection
        const state = crypto.randomUUID();
      
        // Store state in sessionStorage to verify on callback
        sessionStorage.setItem('apple_auth_state', state);
      
        // Build the OAuth parameters
        const params = new URLSearchParams({
          client_id: clientId,
          redirect_uri: window.location.origin + '/auth/apple/callback',
          response_type: 'code id_token',
          response_mode: 'form_post',
          scope: 'name email',
          state: state
        });
      
        // Redirect to Apple's authorization endpoint
        window.location.href = `https://appleid.apple.com/auth/authorize?${params.toString()}`;
      } catch(error){
        this.handleParseError(error, 'signInWithApple(), myStore.js');
        this.loadingSignInWithApple = false;
      }
      // No `finally` reset: assigning `location.href` only *starts* the
      // navigation, and the page stays on screen until Apple answers. Clearing
      // the flag in the same tick meant Vue never rendered the spinner at all,
      // so the button looked dead for the second or two the redirect takes.
      // Coming back through the back button is handled by the button itself.
    },

    getSize( data, string = 'data'){
      let size = (new Blob([JSON.stringify(data)]).size / 1024).toFixed(2) + "KB"
      log(`${string } size in KB: ${size}`);
      return size
    },

    // Marks the welcome tour as done, in the store and in the database: on the user's `userOptions` row
    // (what fetchUserOptions reads `isFirstTime` from) and on `_User`. The row is found by its `user`
    // pointer, not through `_User.userOptions`, which is not always loaded in the page; an account that
    // has no row yet gets one. Returns whether everything was saved.
    async markFirstTimeDone() {
      this.isFirstTime = false;
      const user = Parse.User.current();
      if (!user) return false;

      const saveOptionsRow = async () => {
        let row = await new Parse.Query(UserOptions).equalTo('user', user).first();
        if (!row) {
          row = new UserOptions();
          row.set('user', user);
          row.set('options', useStoreConstants().defaultUserOptions);
          row.setACL(new Parse.ACL(user));
        }
        await row.save({ isFirstTime: false });
      };

      const results = await Promise.allSettled([user.save({ isFirstTime: false }), saveOptionsRow()]);
      const labels = ['_User', 'userOptions'];
      results.forEach((result, i) => {
        if (result.status === 'rejected') console.error(`Could not save isFirstTime on ${labels[i]}:`, result.reason);
      });
      return results.every((result) => result.status === 'fulfilled');
    },

    async fetchUserOptions(){
      const parseOperationsStart = performance.now()
      
      try{
        if(!Parse.User.current()) return;

        /// fetch user options from parse
        let user = Parse.User.current();
        let userOptions = await user.fetch({ include: ['userOptions']});
        // let userOptions = await user.fetch({ include: ['userOptions'], exclude: this.userColumnsToExclude });
        // this.getSize(userOptions, 'userOptions')
        userOptions = userOptions.get('userOptions');
        let options = userOptions ? userOptions.get('options') : undefined;

        if (!userOptions || options == undefined) {
          log("isFirstTime 0");
          try {
            log("isFirstTime 1");
            let userOptions = new UserOptions();
            // `orderBy: 'newFirst'` comes with the defaults. A bare
            // `orderBy = 'newFirst'` here threw (no such variable in a module),
            // so a new account's options were never created.
            let defaultUserOptions = useStoreConstants().defaultUserOptions;
            log('new defaultUserOptions: ', defaultUserOptions);
            this.isFirstTime = true;
            userOptions.set('user', Parse.User.current());
            userOptions.set('options', defaultUserOptions);
            userOptions.setACL(new Parse.ACL(Parse.User.current()))
            Parse.User.current().set('userOptions', userOptions);
            await Parse.User.current().save();
          } catch (error) {
            this.handleParseError(error, 'fetchUserOptions(), myStore.js');
          }
        } else {
          this.recentSearches = userOptions.get('recentSearches') ? userOptions.get('recentSearches') : this.recentSearches;
          this.isFirstTime = userOptions.get('isFirstTime');
          const orderBy = this.userOptions.orderBy;
          this.userOptions = options;
          // The page opened newest first, before this user's own order was known.
          if (options.orderBy !== orderBy && isIn(this.viewName, ['library', 'private'])) this.openView();

          let setImageRatio = useStoreConstants().imageRatioOptions.find(option => option.id === this.userOptions.imageRatio);
          if(setImageRatio.id == undefined || setImageRatio.id != this.userOptions.imageRatio) this.imageRatio = useStoreConstants().imageRatioOptions[0];

          if (this.userOptions.showDescription == undefined) {
            this.userOptions.showDescription = true;
            this.saveUserOptions('fetchUserOptions');
          }

          // Accounts predating the AI language setting have no value stored;
          // the backend already defaults to English, so match it here.
          if (this.userOptions.aiLanguage == undefined) {
            this.userOptions.aiLanguage = defaultUserOptions.aiLanguage;
          }
          if (this.userOptions.aiVoice == undefined) {
            this.userOptions.aiVoice = defaultUserOptions.aiVoice;
          }
          if (this.userOptions.aiAccent == undefined) {
            this.userOptions.aiAccent = defaultUserOptions.aiAccent;
          }

          // await this.fetchUserTags();
        }
      } catch (error) {
        this.handleParseError(error, 'fetchUserOptions(), myStore.js');
      } finally {
        const parseOperationsEnd = performance.now()
        log('[MYSTORE] fetchUserOptions: ', parseOperationsEnd - parseOperationsStart, 'ms')
      }
    },

    async saveUserOptions(origin) {
      try {
        const user = Parse.User.current();
        if (!user) {
          console.warn('No user is currently logged in');
          return;
        }

        log("___________saveUserOptions origin: ", origin)

        let optionsObj = user.get('userOptions');
        // let optionsObj = await user.fetch().then(user => user.get('userOptions'));

        // If no options exist, create new ones
        if (!optionsObj) {
          try {
            const userOptions = new UserOptions();
            userOptions.set('user', user);
            userOptions.set('options', useStoreConstants().defaultUserOptions);

            // Create a new ACL for the user
            const acl = new Parse.ACL(user);
            userOptions.setACL(acl);

            // Save the new options
            await userOptions.save();

            // Update user with reference to new options
            user.set('userOptions', userOptions);
            await user.save();

            optionsObj = userOptions;
          } catch (initError) {
            console.error("Error initializing user options:", initError);
            throw initError;
          }
        }

        // Update existing options
        try {
          log("this.userOptions: ", this.userOptions);
          log("optionsObj.get('options'): ", optionsObj.get('options'));
          log(JSON.stringify(optionsObj.get('options')) !== JSON.stringify(this.userOptions));

          // Only save if changes were made to recentSearches or options
          // if (JSON.stringify(optionsObj.get('recentSearches')) !== JSON.stringify(this.recentSearches) ||
          //     JSON.stringify(optionsObj.get('options')) !== JSON.stringify(this.userOptions)) {

              optionsObj.set('recentSearches', this.recentSearches);
              optionsObj.set('options', this.userOptions);
              await optionsObj.save();

              log("Successfully saved user options");
          // }

          return;
        } catch (saveError) {
          console.error("Error saving options:", saveError);
          throw saveError;
        }
      } catch (error) {
        console.error("Critical error in saveUserOptions:", error);
        throw error;
      }
    },

    async initUserSubscription(user) {
      const userQuery = new Parse.Query(Parse.User)
        .equalTo('objectId', user.id)
      return await userQuery.subscribe()
    },

    async initUserOptionsSubscription() {
      const userOptionsQuery = new Parse.Query(UserOptions)
        .equalTo('user', Parse.User.current())
      return await userOptionsQuery.subscribe()
    },

    async initWebsitesSubscription() {
      try {
        const user = Parse.User.current();
        if (!user) {
          throw new Error('No user logged in for websites subscription');
        }

        let order = 'ascending';
        if (!this.userOptions) {
          console.warn('UserOptions is not initialized, using default order');
          order = 'ascending';
        } else {
          order = this.userOptions.orderBy === 'newFirst' ? 'ascending' : 'descending';
        }

        const websitesQuery = new Parse.Query(Websites);
        // CRITICAL: Filter by current user to ensure LiveQuery works and respects ACLs
        websitesQuery.equalTo('user', user);
        websitesQuery[order]("createdAt");
        websitesQuery.exclude(this.websiteColumnsToExclude);

        if (location.hostname.includes("localhost")) {
          log('Subscribing to websites with query:', {
            userId: user.id,
            order,
            excludedColumns: this.websiteColumnsToExclude
          });
        }

        const subscription = await websitesQuery.subscribe()
        // Register this before other LiveQuery subscriptions finish. A bookmark
        // can be saved while an unrelated subscription is still connecting.
        const addLiveBookmark = (object) => {
          this.keepOffline(object);
          this.addLiveBookmark({ ...object.attributes, objectId: object.id });
        };
        subscription.on('create', addLiveBookmark);
        subscription.on('enter', addLiveBookmark);

        if (location.hostname.includes("localhost")) log('Websites subscription successful');
        return subscription;
      } catch (error) {
        console.error('Detailed error in initWebsitesSubscription:', error);
        console.error('Error stack:', error.stack);
        console.error('Error message:', error.message);
        if (error.code) console.error('Parse error code:', error.code);
        throw error;
      }
    },

    async initBookmarksToImportSubscription(options = {}) {
      try {
        const user = Parse.User.current();
        if (!user) return null;

        const bookmarksToImportQuery = new Parse.Query(BookmarksToImport);
        bookmarksToImportQuery.equalTo('user', user);
        bookmarksToImportQuery.ascending('createdAt');

        const subscription = await bookmarksToImportQuery.subscribe();

        // Default behavior: update store array
        const updateStoreArray = options.updateStoreArray !== false;
        
        // Optional callbacks for external components
        const { onCreateCallback, onDeleteCallback, onUpdateCallback } = options;

        subscription.on('create', (bookmark) => {
          log('New bookmark to import created:', bookmark);
          
          // Update store array if enabled
          if (updateStoreArray) {
            this.bookmarksToImport.push(bookmark.get('url') || bookmark.get('title') || bookmark.id);
          }
          
          // Call external callback if provided
          if (onCreateCallback) onCreateCallback(bookmark);
        });

        subscription.on('delete', (bookmark) => {
          log('Bookmark to import deleted:', bookmark);
          
          // Update store array if enabled
          if (updateStoreArray) {
            const urlToRemove = bookmark.get('url') || bookmark.get('title') || bookmark.id;
            this.bookmarksToImport = this.bookmarksToImport.filter(url => url !== urlToRemove);
          }
          
          // Call external callback if provided
          if (onDeleteCallback) onDeleteCallback(bookmark);
        });

        subscription.on('update', (bookmark) => {
          log('Bookmark to import updated:', bookmark);
          
          // Call external callback if provided (updates don't affect store array)
          if (onUpdateCallback) onUpdateCallback(bookmark);
        });

        if (location.hostname.includes("localhost")) log('BookmarksToImport subscription successful');
        return subscription;
      } catch (error) {
        console.error('Error in initBookmarksToImportSubscription:', error);
        throw error;
      }
    },

    async initImportSessionSubscription(user) {
      try {
        if (!user) user = Parse.User.current();
        if (!user) return null;

        const ImportSession = Parse.Object.extend('ImportSession');
        const sessionQuery = new Parse.Query(ImportSession)
          .equalTo('user', user);

        const subscription = await sessionQuery.subscribe();

        const updateActiveSession = async (obj) => {
          const status = obj.get('status');

          if (status === 'active' || status === 'processing') {
            this.importStatus.session = this.convertImportSessionToObject(obj, user);
            this.importStatus.isActive = true;
            this.importStatus.status = status;
          } else {
            if (this.importStatus.session?.sessionId === obj.get('sessionId')) {
              this.importStatus.session = null;
              this.importStatus.isActive = false;
              this.importStatus.status = 'none';
            }

            const pastSessions = await this.getPastImportSessions(user);
            this.importStatus.history = pastSessions;
          }
        };

        subscription.on('update', updateActiveSession);
        subscription.on('create', updateActiveSession);
        subscription.on('enter', updateActiveSession);

        if (location.hostname.includes('localhost')) log('ImportSession subscription initialized');
        return subscription;
      } catch (error) {
        console.error('Error setting up ImportSession subscription:', error);
        throw error;
      }
    },

    /** Once, for the page's lifetime: what to do when the live connection drops and returns. */
    listenForReconnect() {
      if (liveListening) return
      liveListening = true
      Parse.LiveQuery.on('error', (error) => console.error('LiveQuery connection error:', error));
      Parse.LiveQuery.on('close', () => {
        liveState = 'down'
        forgetViews()
      });
      Parse.LiveQuery.on('open', () => {
        // Whatever changed meanwhile was never announced.
        if (liveState === 'down') this.refreshOnReturn()
        liveState = 'up'
      });
    },

    /** Sign-out: the next user's subscriptions need their own connection. */
    closeLiveQuery() {
      if (!liveUserId) return
      liveUserId = null
      Parse.LiveQuery.close()
      Parse.CoreManager.getLiveQueryController().setDefaultLiveQueryClient(null)
      liveState = 'new'
    },

    async subscribeToParse() {
      const user = Parse.User.current();
      const parseOperationsStart = performance.now()

      if (!user) {
        console.log('No user found, skipping subscription');
        return
      }

      try {
        await this.initialUserFetch()
      } catch (error) {
        console.error('Error in initialUserFetch:', error);
      }

      try {
        // The subscriptions outlive the page: coming back to /app must not add a second set.
        if (liveUserId === user.id) {
          await this.fetchEntitlements();
          return
        }
        liveUserId = user.id
        this.listenForReconnect()
        // One connection for all of them. Subscriptions that start together would
        // each make their own, and a sign-out can only close the last one made.
        await Parse.CoreManager.getLiveQueryController().getDefaultLiveQueryClient()

        const [userSubscription, userOptionsSubscription, websitesSubscription, bookmarksToImportSubscription, importSessionSubscription] = await Promise.all([
          this.initUserSubscription(user),
          this.initUserOptionsSubscription(),
          this.initWebsitesSubscription(),
          user.get('importAccessStatus') ? this.initBookmarksToImportSubscription() : null,
          this.initImportSessionSubscription(user),
          this.fetchEntitlements()
      ])

      // Store the bookmarksToImportSubscription in state
      this.bookmarksToImportSubscription = bookmarksToImportSubscription;
      this.importSessionSubscription = importSessionSubscription;


      // User subscription
      userSubscription.on('open', () => {
        log('User subscription opened successfully');
      });

      userSubscription.on('error', (error) => {
        console.error('User subscription error:', error);
      });

      userSubscription.on('update', async (user) => {
        log('User updated: ', user);

        // The row changed, so the quotas derived from it may have too. Re-ask
        // the endpoint rather than re-deriving them from the columns here.
        await this.fetchEntitlements();

        let oldImporting = this.importing;
        let newImportAccessStatus = user.get('importAccessStatus');

        if(newImportAccessStatus == 'importing'){
          // Use the bookmarksToImport array from state (updated by subscription)
          let remainingBookmarks = this.bookmarksToImport.length;

          if(remainingBookmarks == 0) {
            this.alert.show = false;
            // this.showImportBookmarksModal = false;
            log("setting showImportBookmarksModal to false 1: ", this.showImportBookmarksModal);
            return
          };
          // this.showAlert({
          //     message: `${useNuxtApp().$i18n.t('alerts.import.remaining')} ${remainingBookmarks}`,
          //     permanent: true
          // });
          this.importing = remainingBookmarks;
        } else if(oldImporting){
          const wasCancelled = this.importCancelled;
          this.importCancelled = false;
          if(this.importing && !wasCancelled){
            this.showAlert({
              message: useNuxtApp().$i18n.t('alerts.import.complete'),
              description: useNuxtApp().$i18n.t('alerts.import.complete_description'),
              type: 'success',
            });
            // this.showImportBookmarksModal = false;
          }
          // let newFinishedImporting = user.get('importAccessStatus') == 'completed';

          this.importing = false;
        }

        // Refresh centralized import status on user updates
        await this.refreshImportStatus(user);
      });

      userSubscription.on('delete', (user) => {
        log('User deleted: ', user);
        this.logout()
        // Handle the user deletion logic here
      });

      // User options subscription
      userOptionsSubscription.on('open', () => {
        log('UserOptions subscription opened successfully');
      });

      userOptionsSubscription.on('error', (error) => {
        console.error('UserOptions subscription error:', error);
      });

      userOptionsSubscription.on('update', (object) => {
        this.isFirstTime = object.get('isFirstTime')
        this.userOptions = object.attributes.options;
        this.recentSearches = object.get('recentSearches') ? object.get('recentSearches') : this.recentSearches;
      })

      // Websites subscription
      websitesSubscription.on('open', () => {
        log('Websites subscription opened successfully');
      });

      websitesSubscription.on('error', (error) => {
        console.error('Websites subscription error:', error);
      });

      websitesSubscription.on('update', async (object) => {

        log('websitesSubscription update: ', object);
        this.keepOffline(object);

        // A soft delete reaches us as an update, not a 'delete' event — the row
        // is still in Parse for 30 days. Hiding arrives the same way. Either
        // takes the bookmark out of the places it no longer belongs in, or the
        // code below happily re-adds it to the grid.
        const places = object.get('isDeleted') ? EVERYWHERE : HIDDEN_PLACES[object.get('hiddenFrom') || ''] ?? HIDDEN_PLACES.everywhere;
        this.dropSites([object.id], places);
        if (isIn(this.viewName, places)) return;
        if (wasAdded(object.id)) noteAdded({ ...object.attributes, objectId: object.id });

        // Made offline and still open: the server's new id for it is not the one it was opened with.
        const openId = this.webToShow.objectId;
        if (openId && (useOffline().connection.library?.realId(openId) ?? openId) === object.id) {
          let updatedAttributes = { ...object.attributes };
          // log('updatedAttributes.siteNotes: ', updatedAttributes.siteNotes);
          if(this.pageNotesFocused) updatedAttributes.siteNotes = this.webToShow.siteNotes;

          // Text note: attempt three-way merge when user is actively editing
          if (this.hasFocusTipTap) {
            const incomingNote = updatedAttributes.textNote || ''
            const localNote = this.webToShow.textNote || ''
            const baseNote = this.lastServerTextNote ?? localNote

            const { mergeTextNote, hasContentChanged } = await import('~/utils/noteMerge')
            const remoteChanged = hasContentChanged(baseNote, incomingNote)

            if (remoteChanged) {
              const result = mergeTextNote(baseNote, localNote, incomingNote)
              if (result.merged !== null) {
                // Auto-merge succeeded — apply silently
                updatedAttributes.textNote = result.merged
                this.lastServerTextNote = incomingNote
                if (result.hadConflict) {
                  this.showAlert({
                    message: useNuxtApp().$i18n.t('alerts.live_note.merged_with_conflicts'),
                    type: 'info',
                    timeOnScreen: 4000,
                  })
                }
              } else {
                // Too many conflicts — keep local, notify user
                updatedAttributes.textNote = localNote
                this.lastServerTextNote = incomingNote
                this.showAlert({
                  message: useNuxtApp().$i18n.t('alerts.live_note.conflict'),
                  type: 'warning',
                  timeOnScreen: 6000,
                })
              }
            } else {
              // No remote changes — keep local
              updatedAttributes.textNote = localNote
            }
          } else {
            // Not editing — accept server version and update baseline
            this.lastServerTextNote = updatedAttributes.textNote || null
          }

          if (this.webToShow.siteBody) updatedAttributes.siteBody = this.webToShow.siteBody;
          // `drawing` is excluded from list queries, so a LiveQuery payload carries no
          // snapshot at all — assigning it wholesale would blank an open board. Keep
          // the copy we have, and keep the user's in-progress strokes over a stale
          // server snapshot the same way hasFocusTipTap protects a text note.
          if (this.isEditingDrawing || updatedAttributes.drawing == null) {
            updatedAttributes.drawing = this.webToShow.drawing;
          }
          this.webToShow = updatedAttributes;
          this.webToShow.objectId = openId;
        }

        if(!object.get('pinned') && this.pinnedSites.some(site => site.objectId === object.id)) {
          log('Pinned Removed');

          this.pinnedSites = this.structureParseData(this.pinnedSites.filter(site => site.objectId !== object.id))
        }

        if(object.get('pinned') && !this.pinnedSites.some(site => site.objectId === object.id)) {
          log('Pinned Added');
          log('this.structureParseData([object]) 2: ', this.structureParseData([object]));
          this.getSize(object, 'structureParseData([object]')
        }

        if (this.isFirstTime && !this.filteredSites.some(site => site.objectId === object.id)) {
          const query = new Parse.Query(Websites);
          query.equalTo("objectId", object.id);
          const website = await query.first();
          if (website) {
            let newSite = { ...website.attributes };
            newSite.objectId = website.id;
            this.filteredSites.push(newSite);
          }
        }

        this.replaceSite(object.id, { ...object.attributes, objectId: object.id });
      });

      websitesSubscription.on('delete', (object) => {
        log("website deleted: ", object)
        this.dropSites([object.id])
        useOffline().connection.library?.commit({ remove: { rows: [object.id], bodies: [object.id] } })
      })
      } catch (error) {
        liveUserId = null
        console.error("error subscribing to parse: ", error);
        this.handleParseError(error, 'subscribeToParse(), myStore.js');
      } finally {
        const parseOperationsEnd = performance.now()
        log('[MYSTORE] subscribeToParse 2: ', parseOperationsEnd - parseOperationsStart, 'ms')
      }
    },


    async initialUserFetch(){
      const user = Parse.User.current()

      this.userInfo.username = user.get('username') ?? '';
      this.userInfo.email = user.get('email') ?? '';

      this.importing = user.get('importing');
      log('this.importing: ', this.importing);
      
      // If user has import access, fetch bookmarks from the bookmarksToImport class
      if(user.get('importAccessStatus') == 'importing'){
        try {
          const bookmarksToImportQuery = new Parse.Query(BookmarksToImport);
          bookmarksToImportQuery.equalTo('user', user);
          bookmarksToImportQuery.limit(10000);
          const bookmarksToImportObjects = await bookmarksToImportQuery.find();
          
          // Update the bookmarksToImport array in state
          this.bookmarksToImport = bookmarksToImportObjects.map(bookmark => 
            bookmark.get('url') || bookmark.get('title') || bookmark.id
          );
          
          let remainingBookmarks = this.bookmarksToImport.length;
          
          this.showImportBookmarksModal = false
          log("setting showImportBookmarksModal to false 2: ", this.showImportBookmarksModal);
          
          if(remainingBookmarks == 0) {
            this.alert.show = false;
            this.showImportBookmarksModal = false;
            log("setting showImportBookmarksModal to false 3: ", this.showImportBookmarksModal);
            return
          };
          
          log("remainingBookmarks: ", remainingBookmarks);

          this.showImportStatusModal = true;
        } catch (error) {
          console.error('Error fetching bookmarks to import:', error);
        }
        // Initialize centralized import status after initial fetch
        await this.refreshImportStatus(user);
      }
    },

    handleParseError(err, origin) {
      log("error handleParseError: ", err);
      log("error code: ", err.code);
      log("origin error: ", origin);

      // Only 209 means the session is gone. 101 (object not found, which Parse
      // also returns as "Permission denied" for a request without a session)
      // and 206 (session missing) say nothing about the session itself, and
      // logOut() deletes the session on the server: a LiveQuery subscription
      // sent without a token signed the user out of a working session this way.
      switch (err.code) {
        case Parse.Error.INVALID_SESSION_TOKEN:
          console.error("custom - invalid session token: ", err);
          clearViewCache();
          Parse.User.logOut();
          location.reload();
          break;
        default:
          console.error("error code: ", err.code, err);
          break;
      }
    },

    /**
     * Edit a feedback post on HelpBites. Authors may change title, body, type
     * and platform; admins (whose token carries role: admin) anything. The
     * server decides — this just applies what comes back.
     */
    async updateFeedback(id, patch) {
      if (!id || !patch) return;
      try {
        const { post } = await useFeedbackApi().update(id, patch);
        this.applyFeedbackPost(post);
        return post;
      } catch (error) {
        console.error("error updating feedback: ", error);
        this.showAlert({ type: 'error', message: error.message });
        throw error;
      }
    },

    async getParseConfig(){
      const config = await Parse.Config.get();
      let modalMessage = config.attributes.modalMessage;
    },

    async fetchPlans() {
      try {
        // `/api/getPlans` proxies the backend's `GET /v1/plans`, so this is the
        // published catalogue rather than a copy of it. Entries are plan rows:
        // group them with `groupPlansByTier` to render a card per tier.
        const fetchedPlans = await $fetch(`/api/getPlans`);
        this.plans = Array.isArray(fetchedPlans) ? fetchedPlans : [];
      } catch (error) {
        console.error('Error fetching plans:', error);
        this.plans = [];
      }
    },

    /**
     * Load the signed-in user's plan, quotas and feature flags.
     *
     * One request answers what plan, what limits, how much is spent and what is
     * unlocked. Everything that used to be assembled here from
     * `user.get('currentPlan')` plus the `usage` column now comes from it.
     *
     * Returns the response so callers that need a fresh reading (the save gate)
     * can act on it without waiting for the state to propagate.
     *
     * `sync: true` first asks the backend to re-derive the plan from Stripe
     * (`POST /v1/me/plan/refresh`). Use it on return from checkout: the user is
     * back before Stripe's webhook lands, and without this the success screen
     * shows the plan they just left.
     */
    async fetchEntitlements({ sync = false } = {}) {
      if (!Parse.User.current()) return null;

      try {
        const { backendFetch } = useBackendFetch();
        if (sync) {
          await backendFetch('me/plan/refresh', { method: 'POST' }).catch((error) => {
            console.error('Error refreshing plan from Stripe:', error);
          });
        }
        const entitlements = await backendFetch('me/entitlements');

        this.entitlements = entitlements;
        this.userPlan = entitlements.plan ?? {};
        this.usage = entitlements.usage ?? null;
        this.features = entitlements.features ?? {};
        this.billingEnabled = Boolean(entitlements.billing?.enabled);

        return entitlements;
      } catch (error) {
        console.error('Error fetching entitlements:', error);
        return null;
      }
    },

    async checkIfAdmin(){
      console.log('checkIfAdmin()');
      const router = useRouter();

      if(!Parse.User.current()){
        this.isAdmin = false;
        router.replace({ path: '/'})
        return false
      }      
      
      try {
        let isAdminRes = await $fetch('/api/auth/isAdmin')
        console.log('isAdminRes: ', isAdminRes);
        if (isAdminRes.isAdmin) {
            this.isAdmin = true;
            return true
        } else {
            this.isAdmin = false;
            router.replace({ path: '/'});
            return false
        }
      } catch (error) {
        this.isAdmin = false;
        console.error("Error checking admin role: ", error);
        this.handleParseError(error, 'checkIfAdmin(), myStore.js');
        return false
      }
    },

    copyToClipboard(text, showNotification = true) {
      try {
        navigator.clipboard.writeText(text);
        text = text.slice(0, 40) + (text.length > 40 ? '...' : '');
        if(showNotification) this.showAlert({ type: 'success', message: useNuxtApp().$i18n.t('alerts.clipboard.copy_success', { text }) });
      } catch (error) {
        console.error("Error copying text: ", error);
        this.showAlert({ type: 'error', message: useNuxtApp().$i18n.t('alerts.clipboard.copy_error') });
      }
    },

    /**
     * Metadata for a link, for the card shown while it is being saved.
     *
     * Always answers with an object, never a half one. The endpoint hands back
     * its own error when a site refuses a server-side fetch — IMDb and plenty
     * of others 403 one — and an error reads exactly like a preview to the
     * card: truthy, with no title and no image, which is how the composer came
     * to draw a blank gradient with nothing under it. A link that cannot be
     * read still has a URL, and the card can name it.
     */
    async fetchWebsitePreview(url) {
      const unavailable = { title: '', description: '', imageUrl: '', url, unavailable: true };
      try {
        const preview = await $fetch('/api/fetchWebsitePreview', { method: 'post', body: { url } });
        if (!preview || preview.error || (!preview.title && !preview.imageUrl)) return unavailable;
        return preview;
      } catch (error) {
        log('error fetching website preview: ', error);
        return unavailable;
      }
    },

    async getBookmarksToImport(){
      if(this.bookmarksToImport.length == 0){
        let user = await Parse.User.current().fetch();
        let bookmarkFile = await user.get('importedBookmarks');
        await this.importBookmarksFile(bookmarkFile._url || bookmarkFile.url(), true)
      }
    },

    // ===== Import Status Helpers =====
    convertImportSessionToObject(sessionObj, user) {
      return {
        sessionId: sessionObj.get('sessionId'),
        batchId: sessionObj.get('batchId'),
        user,
        startedAt: sessionObj.get('startedAt'),
        completedAt: sessionObj.get('completedAt'),
        totalBookmarks: sessionObj.get('totalBookmarks') || 0,
        processedBookmarks: sessionObj.get('processedBookmarks') || 0,
        failedBookmarks: sessionObj.get('failedBookmarks') || 0,
        skippedBookmarks: sessionObj.get('skippedBookmarks') || 0,
        currentlyProcessing: sessionObj.get('currentlyProcessing'),
        estimatedCompletion: sessionObj.get('estimatedCompletion'),
        processingRate: sessionObj.get('processingRate') || 0,
        status: sessionObj.get('status') || 'inactive',
        lastProgressUpdate: sessionObj.get('lastProgressUpdate'),
        accessType: sessionObj.get('accessType'),
        originalBookmarkCount: sessionObj.get('originalBookmarkCount') || 0,
        filteredBookmarkCount: sessionObj.get('filteredBookmarkCount') || 0,
        errors: sessionObj.get('errors') || [],
        milestones: sessionObj.get('milestones') || {},
        performance: sessionObj.get('performance') || {},
        batchInfo: sessionObj.get('batchInfo') || null,
        initializationMessage: sessionObj.get('initializationMessage')
      }
    },

    async getActiveImportSession(user) {
      try {
        if (!user) user = Parse.User.current();
        if (!user) return null;

        const ImportSession = Parse.Object.extend('ImportSession');
        const query = new Parse.Query(ImportSession);
        query.equalTo('user', user);
        query.containedIn('status', ['active', 'processing']);
        query.descending('createdAt');

        const active = await query.first();
        if (!active) return null;
        return this.convertImportSessionToObject(active, user);
      } catch (error) {
        console.error('Error getting active session:', error);
        return null;
      }
    },

    async getPastImportSessions(user) {
      try {
        if (!user) user = Parse.User.current();
        if (!user) return [];

        const ImportSession = Parse.Object.extend('ImportSession');
        const query = new Parse.Query(ImportSession);
        query.equalTo('user', user);
        query.notContainedIn('status', ['active', 'processing']);
        query.descending('createdAt');
        query.limit(10);

        const sessions = await query.find();
        return sessions.map(session => this.convertImportSessionToObject(session, user));
      } catch (error) {
        console.error('Error getting past sessions:', error);
        return [];
      }
    },

    isTauri() {
      return false;
    },

    async refreshImportStatus(user) {
      try {
        if (!user) user = Parse.User.current();
        if (!user) return;

        const remainingCount = this.bookmarksToImport.length;
        const activeSession = await this.getActiveImportSession(user);
        const pastSessions = await this.getPastImportSessions(user);

        this.importStatus = {
          status: activeSession?.status || 'none',
          isActive: !!activeSession,
          session: activeSession,
          batch: null,
          remaining: Number(remainingCount || 0),
          failures: [],
          history: pastSessions
        };
      } catch (error) {
        console.error('Error refreshing import status:', error);
      }
    },

    /**
     * Put a list of urls in the import modal, preselecting what the plan still
     * allows. Shared by file imports and connected services (Raindrop, …).
     */
    setBookmarksToImport(urls) {
      let importLimit = this.importLimit;
      const usedBookmarks = Parse.User.current()?.get('usage')?.currentMonth?.bookmarksTotal ?? 0;
      if (Number.isInteger(usedBookmarks)) importLimit -= usedBookmarks;

      const bookmarks = [...new Set(urls)].filter(url => this.isValidUrl(url));
      this.selectedBookmarksToImport = bookmarks.slice(0, Math.max(0, importLimit));
      this.bookmarksToImport = [...bookmarks].sort();
      this.showImportBookmarksModal = true;
    },

    // TODO: Test and finish import bookmark paying process
    async importBookmarksFile(file, isUrl = false){
      let user = Parse.User.current();
      user = await user.fetch();

      log("user: ", user);
      
      let totalImportedBookmarks = user.get('totalImportedBookmarks') || 0;
      this.totalImportedBookmarks = totalImportedBookmarks;

      let numberOfBookmarks;
      let fileExtension;
      let bookmarks = [];
      let parseFile;
      let fileUrl;

      try {
        if(file == undefined){
          file = document.getElementById('importBookmarks').files[0];
          log("file: ", file);
        }

        if(!isUrl){
          this.showSettingsModal = false;
          this.showAlert({
              type: 'info',
              message: useNuxtApp().$i18n.t('alerts.import.progress'),
              description: useNuxtApp().$i18n.t('alerts.import.progress_description'),
              permanent: true
          });

          parseFile = new Parse.File(file.name, file);
          let savedFile = await parseFile.save();
          console.log('savedFile: ', savedFile)

          fileUrl = parseFile.url();
          fileExtension = file.name.split('.').pop();
        } else{
          fileUrl = file;
          fileExtension = fileUrl.split('.').pop();
        }

        if (location.hostname.includes("localhost")){
          log("File extension:", fileExtension);
        }

        async function getNumberOfBookmarks(fileExtension) {
            let sourceText;

            if (isUrl) {
                sourceText = await (await fetch(fileUrl)).text();
            } else {
                sourceText = await file.text();
            }

            switch (fileExtension) {
                case 'html':
                    const parser = new DOMParser();
                    const htmlDoc = parser.parseFromString(sourceText, 'text/html');
                    const links = htmlDoc.querySelectorAll('a');
                    links.forEach(link => {
                        const href = link.href;
                        if (href && (href.startsWith('http://') || href.startsWith('https://')) && !bookmarks.includes(href)) {
                            bookmarks.push(href);
                        }
                    });
                    break;

                case 'txt':
                    bookmarks = sourceText.replace(/,/g, '\n');
                    bookmarks = bookmarks.replace(/\n+/g, '\n').trim();
                    bookmarks = bookmarks.split('\n');
                    break;

                case 'csv':
                    bookmarks = sourceText.replace(/,/g, '\n');
                    bookmarks = bookmarks.replace(/\n+/g, '\n').trim();
                    bookmarks = bookmarks.split('\n');
                    bookmarks = bookmarks.filter(url => url.includes('http'));
                    break;
            }

            bookmarks = [...new Set(bookmarks)];

            return bookmarks.length;
        }

        numberOfBookmarks = await getNumberOfBookmarks(fileExtension);
        this.alert.show = false;

        log("before length: ", bookmarks.length);
        bookmarks = bookmarks.filter(url => this.isValidUrl(url));
        let canImport = this.importAccessData?.hasAccess;

        log("this.importAccessData: ", this.importAccessData);
        log("canImport: ", canImport);

        this.setBookmarksToImport(bookmarks);

        log("numberOfBookmarks 2: ", numberOfBookmarks);
        log("selectedBookmarksToImport: ", this.selectedBookmarksToImport.length);
        log("userId: ", user.id);
        user.set('importedBookmarks', parseFile);
        await user.save();
      } catch (error) {
          log("error: ", error);
          this.showAlert({
              message: useNuxtApp().$i18n.t('alerts.import.error'),
              type: 'error'
          })
      }
    },

    markedText(text) {
      return renderMarkdown(text)
    },

   isValidUrl(url){
     try {
        url = url.trim()
        if(url.startsWith('javascript'))return false;
        const newUrl = new URL(url);

        if(newUrl.protocol != 'http:' && newUrl.protocol != 'https:') return false;

        return true;
      } catch (error) {
        log(`${url} is not a valid url: ${error} `);
        return false;
      }
    },

    async createCheckoutSession({ priceId, type = 'subscription', plan = null, showYearly = false }) {
      try {
        // Check if user is authenticated
        if (!Parse.User.current()) {
          this.showAuthModal = true;
          return { success: false, error: 'User not authenticated' };
        }

        let finalPriceId = priceId;

        // A plan row from `/v1/plans` is sold under its own `planId` — that id
        // *is* the Stripe price id, which is what lets the webhook resolve a
        // plan with no translation table. Callers that render a card per tier
        // pass the row for the chosen cadence (see `planForCadence`).
        if (type === 'subscription' && plan) {
          finalPriceId = plan.planId ?? finalPriceId;
        }

        // Handle import pricing
        if (type === 'import') finalPriceId = 'webbites-import';

        const stripeSession = await $fetch('/api/create-checkout-session', {
          method: 'post',
          body: {
            priceId: finalPriceId,
          }
        });

        if (stripeSession?.stripeUrl) {
          window.open(stripeSession.stripeUrl, '_blank');
          return { success: true, stripeSession };
        }

        throw new Error('No stripe URL received');
      } catch (error) {
        console.error('createCheckoutSession error:', error);
        console.error('error.statusCode: ', error.statusCode);
        console.error('error.message: ', error.message);
        console.error('error.data: ', error.data);

        // Extract error details from FetchError structure
        const statusCode = error.statusCode || error.data?.statusCode;
        const errorMessage = error.data?.message || error.message;

        // Handle specific error for duplicate subscription plan
        if (statusCode === 400 && errorMessage === 'User already has this subscription plan') {
          this.showAlert({
            message: useNuxtApp().$i18n.t('alerts.subscription.duplicate_plan'),
            type: 'danger',
            timeOnScreen: 8000
          });
          return { success: false, error: 'User already has this subscription plan' };
        }

        return { success: false, error: errorMessage || 'Failed to create checkout session' };
      }
    },

    cleanHtml(html, url) {
      try {
            if (!html) return ''

            // `<script>` first and by tag, not by content: hydration payloads
            // (`<script type="application/json">{"props":…}`) are what leaked
            // into readers as walls of JSON. `<noscript>`/`<template>` hide the
            // same kind of junk, and nav/header/footer are page furniture that
            // has no business inside an article body.
            let cleanHtml = html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
                .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
                .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, '')
                .replace(/<template\b[^<]*(?:(?!<\/template>)<[^<]*)*<\/template>/gi, '')
                .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, '')
                .replace(/<(nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
                .replace(/<head\b[^<]*(?:(?!<\/head>)<[^<]*)*<\/head>/gi, '')
                .replace(/style=["'].*?["']/gi, '')
                .replace(/class=["'].*?["']/gi, '')
                .replace(/<link[^>]*>/gi, '')
                .replace(/<meta[^>]*>/gi, '')
                .replace(/\s+class=["'][^"']*["']/gi, '')
                .replace(/<title\b[^<]*(?:(?!<\/title>)<[^<]*)*<\/title>/gi, '')
                .replace(/<p>\s*<\/p>/gi, '') // Remove empty p tags
                .replace(/<a\s*>\s*<\/a>/gi, '') // Remove empty a tags
                .replace(/href=["'](?!http)(.*?)["']/gi, `href="${url}$1"`)
                .replace(/<img[^>]*data-lazy-src=["']([^"']+)["'][^>]*>/gi, (match, lazySrc) => {
                    return match.replace(/src=["'][^"']*["']/, `src="${lazySrc}"`);
                });

            // Bookmarks saved before the extractor was fixed have hydration
            // payloads baked into their stored text, where no tag-stripping can
            // reach them. Drop the blobs so those rows read correctly too,
            // without waiting on a re-extraction.
            //
            // Only for those legacy bodies: they are flat text with no block
            // markup. A properly extracted article is left alone, so a JSON
            // sample inside a <code> block survives as written.
            const hasBlockMarkup = /<(p|h[1-6]|li|blockquote|pre|article)\b/i.test(cleanHtml)
            if (!hasBlockMarkup) {
                cleanHtml = cleanHtml.replace(/\{\s*["'][^"']{1,80}["']\s*:[\s\S]{0,20000}?\}(?=\s|<|$)/g, ' ')
            }

            // Last, and nothing after it: the steps above only tidy the text,
            // this is what makes a page written by someone else safe to show.
            return articleHtml(expandImageMarkers(cleanHtml))
        } catch (error) {
            log("error cleaning html: ", error);
            return articleHtml(html)
        }
    },

    getBadgeColor(status, type){
      switch (status.value) {
        case 'done':
          if (type === 'text') return 'text-green-600 dark:text-green-400 ';
          if (type === 'border') return 'border-green-100 dark:border-green-500 ';
          return 'bg-green-50 dark:bg-green-400/10 ';
        case 'in-progress':
          if (type === 'text') return 'text-cyan-600 dark:text-cyan-400 ';
          if (type === 'border') return 'border-cyan-100 dark:border-cyan-500 ';
          return 'bg-cyan-50 dark:bg-cyan-400/10 ';
        case 'backlog':
          if (type === 'text') return 'text-yellow-600 dark:text-yellow-400 ';
          if (type === 'border') return 'border-yellow-100 dark:border-yellow-500 ';
          return 'bg-yellow-50 dark:bg-yellow-400/10 ';
        case 'pending':
          if (type === 'text') return 'text-neutral-600 dark:text-neutral-200 ';
          if (type === 'border') return 'border-neutral-100 dark:border-neutral-300 ';
          return 'bg-neutral-50 dark:bg-neutral-400/10 ';
        case 'closed':
          if (type === 'text') return 'text-red-600 dark:text-red-400 ';
          if (type === 'border') return 'border-red-100 dark:border-red-500 ';
          return 'bg-red-50 dark:bg-red-400/10 ';
        default:
          if (type === 'text') return 'text-gray-600 dark:text-gray-400 ';
          if (type === 'border') return 'border-gray-100 dark:border-gray-500 ';
          return 'bg-gray-50 dark:bg-gray-400/10 ';
      }
    }

    // getTweet(){
    //   try {
    //       // let tweet = props.website.noEmbedCode;
    //       let tweet = this.webToShow.value.noEmbedCode;
    //       tweet = tweet.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
    //       tweet = tweet.replace(/T\d+:\d+:\d+\.\d+Z"/g, '"');
    //       tweet = tweet.replace('twitter-tweet', 'tweet');
    //       return tweet;
    //   } catch (error) {
    //       return '';
    //   }
    // },
  },
})
