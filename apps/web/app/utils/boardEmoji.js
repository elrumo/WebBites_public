/**
 * An emoji for a board from its name, in any of the app's languages:
 * "Regalos Mami" → 🎁, "Recipes" → 🍳, "旅行" → ✈️. '' when nothing fits.
 *
 * ponytail: a keyword table, not a model. Words match a stem plus a short
 * ending (plurals, -ing); Chinese, Japanese and Korean match anywhere in the
 * name. Grow the table when a common name misses.
 */

// Earlier rows win, so things come before people: "Regalos Mami" is a gift.
const TABLE = [
  ['🎁', 'gift present wishlist wunschliste regalo regal cadeau geschenk deseo プレゼント ギフト 贈り物 선물 礼物 禮物'],
  ['🎂', 'birthday cumpleanos aniversari anniversaire geburtstag 誕生日 생일 生日'],
  ['💍', 'wedding boda casament mariage hochzeit 結婚 결혼 婚礼'],
  ['🎄', 'christmas xmas navidad nadal noel weihnachten クリスマス 크리스마스 圣诞'],
  ['🎃', 'halloween'],
  ['🎉', 'party fiesta festa fete feier celebration パーティー 파티 派对'],
  ['🍳', 'recipe cooking cook receta recepta recette rezept cocina cuina cuisine kochen レシピ 料理 레시피 요리 食谱 菜谱 烹饪'],
  ['☕', 'coffee cafe kaffee コーヒー カフェ 커피 카페 咖啡'],
  ['🍷', 'wine vino vin wein cocktail drinks bebidas ワイン 와인 葡萄酒'],
  ['🍕', 'food comida menjar nourriture essen restaurant 食べ物 レストラン 음식 맛집 美食 餐厅'],
  ['✈️', 'travel trip viaje viatge voyage reise urlaub vacation holiday vacaciones vacances flight vuelo 旅行 여행 旅游'],
  ['🏖️', 'beach playa platja plage strand'],
  ['🏔️', 'hiking mountain montana muntanya montagne berg wandern senderismo 登山 등산'],
  ['🗺️', 'map places lugares llocs lieux 地図 지도 地图'],
  ['🏠', 'home house casa maison haus zuhause hogar llar decor decoration decoracion decoracio interior furniture muebles mobles meubles mobel インテリア 인테리어 家居 装修'],
  ['🛒', 'shopping shop compras compres achats einkaufen einkauf groceries supermercado 買い物 ショッピング 쇼핑 장보기 购物'],
  ['👗', 'fashion clothes outfit style ropa roba moda vetements kleidung ファッション 패션 时尚 衣服'],
  ['💄', 'beauty makeup belleza bellesa beaute maquillaje schonheit 美容 コスメ 뷰티 화장품 美妆'],
  ['🏋️', 'fitness gym workout exercise training gimnasio gimnas ejercicio exercici sport deporte esport entrenamiento entrenament 筋トレ ジム 運動 운동 헬스 健身 运动'],
  ['🧘', 'yoga meditation meditacion meditacio mindfulness wellness bienestar benestar ヨガ 瞑想 요가 명상 瑜伽 冥想'],
  ['💊', 'health salud salut sante gesundheit medical medicina medizin 健康 건강'],
  ['⚽', 'football soccer futbol fussball fußball basketball baloncesto tennis tenis サッカー 축구 足球'],
  ['🐶', 'dog pet perro gos chien hund mascota animals animales ペット 강아지 반려 宠物'],
  ['🐱', 'cat gato gat katze 고양이'],
  ['🌱', 'garden plant jardin jardi jardinage garten plantas plantes pflanzen ガーデニング 植物 정원 식물 园艺'],
  ['👶', 'baby bebe nado kids ninos nens enfants kinder parenting maternidad 赤ちゃん 子育て 아기 육아 宝宝 育儿'],
  ['📰', 'news noticias noticies actualites nachrichten article articulo blog newsletter ニュース 뉴스 新闻'],
  ['📚', 'books book reading read libros llibres livres bucher buch lectura lecture lesen literature 読書 本棚 독서 책 读书 书单 阅读'],
  ['🎓', 'learn study course tutorial education school university aprender estudiar aprendre apprendre etudes lernen schule uni universidad 勉強 学習 공부 학습 学习'],
  ['🗣️', 'language idiomas idiomes langues sprachen english ingles spanish espanol french frances german aleman japanese 語学 英語 영어 언어 语言 英语'],
  ['🤖', 'ai ia ki llm gpt chatgpt claude 人工知能 인공지능 人工智能'],
  ['💻', 'code coding programming dev developer software programacion programacio programmation programmierung tech tecnologia technologie github プログラミング 開発 개발 코딩 编程 开发'],
  ['📱', 'apps app aplicaciones aplicacions applications mobile movil iphone android ios アプリ 앱 应用'],
  ['🔧', 'tools tool herramientas eines outils werkzeug utilities ツール 도구 工具'],
  ['🎨', 'design diseno disseny art arte inspiration inspiracion inspiracio ui ux illustration ilustracion kunst デザイン アート 디자인 아트 设计 艺术'],
  ['📷', 'photo photography fotografia foto fotografie camera camara 写真 カメラ 사진 摄影 照片'],
  ['🎬', 'movies movie films film cine cinema peliculas series serie tv netflix filme 映画 ドラマ 영화 드라마 电影 电视剧'],
  ['🎵', 'music musica musique musik songs canciones cancons playlist spotify 音楽 음악 音乐'],
  ['🎮', 'games gaming game juegos jocs jeux spiele videojuegos videojocs ゲーム 게임 游戏'],
  ['🚗', 'cars car coches coche cotxes voitures voiture autos motor motos 自動車 クルマ 자동차 汽车'],
  ['🔬', 'science ciencia wissenschaft research investigacion recherche forschung papers 科学 研究 과학 연구'],
  ['🏛️', 'history historia histoire geschichte politics politica politique politik 歴史 政治 역사 정치 历史'],
  ['💰', 'money finance finanzas finances finanzen invest investing inversion inversions budget presupuesto pressupost ahorro saving crypto banking お金 投資 家計 재테크 투자 理财 投资'],
  ['📈', 'marketing seo growth sales ventas vendes ventes vertrieb analytics data datos dades donnees daten マーケティング データ 마케팅 데이터 营销 数据'],
  ['🔐', 'security seguridad seguretat securite sicherheit privacy privacidad passwords セキュリティ 보안 安全'],
  ['🚀', 'startup launch projects project proyectos projectes projets projekte プロジェクト 프로젝트 项目'],
  ['💼', 'work job career trabajo feina treball travail arbeit business negocio empresa oficina office buro beruf 仕事 업무 工作'],
  ['📅', 'event eventos esdeveniments evenements termine calendar agenda plans planes イベント 予定 일정 이벤트 活动 日程'],
  ['✅', 'todo todos task tareas tasques taches aufgaben pendientes タスク やること 할일 待办 任务'],
  ['📝', 'note nota notizen apuntes writing escritura escriptura ecriture schreiben メモ ノート 메모 노트 笔记'],
  ['💡', 'ideas idea ideen idees アイデア 아이디어 想法 灵感'],
  ['❤️', 'favorit favourite preferits favoris love amor liebe お気に入り 즐겨찾기 收藏 最爱'],
  ['👩', 'mom mum mother mommy mama mami mare mere mutter ママ お母さん 엄마 어머니 妈妈'],
  ['👨', 'dad father daddy papa papi pare pere vater パパ お父さん 아빠 아버지 爸爸'],
  ['👨‍👩‍👧', 'famil 家族 가족 家人 家庭'],
  ['👫', 'friend amigos amics amis freunde 友達 친구 朋友']
]

// Lower case without accents: "Cumpleaños" → "cumpleanos". Only Latin accents
// go; NFD leaves Hangul and kana marks that the keywords carry too.
const fold = (text) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const CJK = /[぀-ヿ㐀-鿿가-힯ᄀ-ᇿ]/

const ROWS = TABLE.map(([emoji, words]) => {
  const keys = fold(words).split(' ')
  return { emoji, stems: keys.filter(k => !CJK.test(k)), anywhere: keys.filter(k => CJK.test(k)) }
})

// A short stem ("art", "app") must be the whole word, give or take an "s",
// so "Articles" is not art; a longer one takes a plural or "-ing".
const matches = (word, stem) => {
  if (!word.startsWith(stem)) return false
  const rest = word.slice(stem.length)
  if (stem.length < 4) return rest === '' || rest === 's'
  return rest.length <= (stem.length < 5 ? 3 : 4)
}

export function suggestBoardEmoji(name) {
  const text = fold(String(name ?? '')).trim()
  if (!text) return ''
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const row = ROWS.find(({ stems, anywhere }) =>
    anywhere.some(key => text.includes(key)) || words.some(word => stems.some(stem => matches(word, stem)))
  )
  return row?.emoji ?? ''
}
