// AIが生成したJSの文字列に混ざった中国語の字体（例:「処理済」→「处理済」）を、日本の字体へ戻す（DOM非依存の純粋関数）。
// 【AIメモ】標準モデル（qwen2.5-coder-7b）は、YAMLに「処理済」と正しく書いてあっても、JSで「处理済」と書くことがある。
// そのままだとDBへ誤った文字が入り、検索で見つからなくなる。例文によらず出るため、プロンプトではなくコードで戻す。
// 置き換えるのは、直した語が依頼文・YAMLに実在する時だけ（根拠の無い語は触らない）。コメント・変数名も触らない。
// 仮名の表記（「りんご」→「リンゴ」）と、混ざったハングル（「ばな나」）も、同じ考え方で戻す。

// 「中国の字体＋日本の字体」の2文字ずつの並び。中国の字体は、JIS X 0208に無い字だけ（日本語の文章では普通使わない字）
const ONE =
    "䌷紬专専业業丛叢东東两両严厳丧喪丰豊临臨为為丽麗举挙义義乌烏乐楽乔喬习習乡郷书書买買产産亩畝亲親亿億仅僅仓倉仪儀仿倣众衆优優伞傘伟偉传伝伤傷伦倫伪偽佣傭侄姪侣侶侦偵侧側侨僑俭倹债債值値倾傾偿償储儲兰蘭" +
    "关関兴興养養兽獣冈岡军軍农農冻凍净浄减減凑湊凤鳳凯凱击撃划劃刘劉则則刚剛创創别別剂剤剑剣剧劇劝勧务務动動劳労势勢勋勲华華协協单単卖売卧臥卫衛卽即厅庁压圧厌厭县県变変叠畳吓嚇吕呂吨噸启啓吳呉吴呉呗唄员員" +
    "响響哗嘩唤喚喷噴团団园園围囲图図圆円圣聖场場块塊坚堅坛壇坟墳坠墜垒塁垦墾增増壳殻处処备備头頭夺奪奋奮奖奨妆粧妇婦姊姉娄婁娛娯娱娯婴嬰孙孫宁寧实実宠寵审審宪憲宫宮宽寛宾賓寬寛对対寻尋导導尔爾尘塵尝嘗层層" +
    "岁歳岚嵐岛島岭嶺巢巣币幣帅帥师師帐帳帘簾带帯庆慶库庫应応庙廟废廃开開异異张張弹弾强強归帰录録彻徹徵徴德徳忆憶忧憂怀懐态態总総恳懇恶悪恼悩悬懸惊驚惩懲惯慣愤憤戏戯战戦户戸戾戻扑撲执執扩拡扫掃扬揚扰擾抚撫" +
    "护護报報拟擬拥擁择択挥揮损損换換揭掲摄摂摇揺擊撃敌敵斋斎斩斬时時昙曇显顕晓暁晚晩暂暫曆暦术術杀殺杂雑权権杨楊极極构構枫楓查査栅柵标標栈桟栉櫛栋棟栌櫨栏欄树樹样様桥橋桦樺检検棱稜榨搾樱桜橹櫓欢歓步歩歲歳" +
    "歷歴毁毀每毎毕畢汉漢汤湯沟溝泽沢洁潔洼窪浊濁测測济済浓濃涂塗涉渉涟漣涡渦润潤涧澗涩渋淚涙渍漬渐漸渔漁渴渇溃潰满満滥濫滨浜滩灘濑瀬濒瀕瀨瀬灭滅灵霊灾災灿燦炼煉烛燭烦煩烧焼热熱焰焔爱愛爷爺牵牽牺犠狈狽狮獅" +
    "狱獄猎猟环環现現玺璽產産电電畅暢疗療盐塩监監盘盤矫矯矶磯矿鉱砚硯础礎硕碩确確磷燐祯禎祸禍离離秃禿种種积積稅税稳穏穷窮窑窯窥窺竖竪竞競笃篤笔筆简簡类類粪糞紧緊絕絶綠緑緣縁纠糾红紅纤繊约約级級纪紀纬緯纮紘" +
    "纯純纱紗纲綱纳納纵縦纷紛纸紙纹紋纺紡纽紐线線绀紺练練组組绅紳细細织織终終绍紹经経结結绔袴绘絵给給绚絢络絡绝絶绞絞统統绢絹继継绩績绪緒绫綾续続绯緋绳縄维維绵綿绶綬综綜绽綻绿緑缀綴缅緬缓緩缔締编編缘縁缚縛" +
    "缝縫缟縞缠纏缩縮缮繕缲繰罗羅罚罰罢罷羡羨聋聾职職联聯聪聡肃粛肠腸肤膚肾腎肿腫胀脹胜勝脏臓脑脳脓膿脫脱腾騰舆輿舰艦艺芸节節芜蕪苇葦苍蒼苎苧苏蘇茑蔦茧繭荆荊荞蕎荡蕩荣栄荫蔭药薬莲蓮莳蒔萤蛍营営萨薩蓝藍虏虜" +
    "虑慮虛虚虾蝦蚀蝕蚁蟻补補袄襖袭襲见見观観规規视視览覧觉覚誊謄說説计計订訂认認讨討让譲训訓议議讯訊记記讲講许許论論讼訟设設访訪诀訣证証评評识識诈詐诉訴诊診词詞诏詔译訳试試诗詩诘詰诚誠话話诞誕诠詮诣詣该該" +
    "详詳诧詫语語误誤诱誘说説请請诸諸诹諏诺諾读読诽誹课課谁誰调調谅諒谈談谊誼谋謀谍諜谒謁谓謂谕諭谘諮谚諺谛諦谜謎谢謝谣謡谦謙谨謹谬謬谱譜賴頼贝貝贞貞负負贡貢财財责責贤賢败敗账帳货貨质質贩販贫貧购購贮貯贯貫" +
    "贰弐贳貰贴貼贵貴贷貸贸貿费費贺賀贼賊贿賄赁賃赂賂资資赈賑赋賦赌賭赏賞赐賜赔賠赖頼赝贋赞賛赠贈趋趨跃躍车車轨軌轩軒转転轮輪软軟轰轟轴軸轻軽载載较較辅輔辈輩辉輝辑輯输輸辔轡辖轄辙轍边辺辽遼达達迁遷过過运運" +
    "还還这這进進远遠违違连連迟遅适適选選逊遜递逓遗遺邮郵邻隣郑鄭鄉郷酱醤酿醸醬醤释釈鉴鑑銳鋭錄録针針钉釘钏釧钓釣钝鈍钢鋼钦欽钩鈎钱銭钲鉦钴鈷钵鉢铁鉄铃鈴铅鉛铎鐸铜銅铠鎧铣銑铫銚铭銘铳銃银銀铸鋳锁鎖锄鋤锅鍋" +
    "锈錆锋鋒锐鋭锖錆错錯锚錨锡錫锥錐锦錦锭錠键鍵锯鋸锷鍔锹鍬锻鍛镀鍍镇鎮镜鏡镝鏑镫鐙长長閱閲门門闪閃闭閉问問闰閏闲閑间間闷悶闻聞阀閥阁閣阅閲队隊阳陽阴陰阵陣阶階际際陆陸陈陳险険隐隠难難雏雛雞鶏雾霧韩韓頰頬" +
    "页頁顶頂顷頃项項顺順须須顽頑顾顧顿頓颁頒预預领領颇頗颊頬频頻颕頴颖穎题題颚顎颜顔额額颠顛风風飞飛飨饗饥飢饭飯饮飲饰飾饱飽饲飼饴飴饵餌饼餅饿餓馆館马馬驯馴驰馳驱駆驳駁驹駒驻駐驾駕驿駅骂罵验験骏駿骑騎骚騒" +
    "鱼魚鲁魯鲇鮎鲋鮒鲑鮭鲔鮪鲛鮫鲜鮮鲣鰹鲤鯉鲭鯖鲷鯛鲸鯨鳄鰐鳅鰍鳍鰭鳕鱈鳗鰻鳞鱗鳟鱒鸟鳥鸠鳩鸡鶏鸢鳶鸣鳴鸨鴇鸭鴨鸳鴛鸿鴻鹄鵠鹈鵜鹉鵡鹏鵬鹤鶴鹫鷲鹭鷺鹰鷹黑黒齐斉齿歯龄齢龟亀" +
    // JIS X 0208にあるが、日本語の文章では普通使わない字（「单价」。2026-12-28に7Bで確認）
    "价価";
// 日本の字体の候補が複数ある字（先頭が中国の字体、残りが候補）
const MULTI = "历歴暦 发発髪 叹嘆歎 复復複 枪槍鎗 泷瀧滝 胁脅脇 获獲穫 钟鍾鐘 铺鋪舗 锤錘鎚 龙龍竜";

const TO_JP = new Map<string, string[]>();
for (let i = 0; i < ONE.length; i += 2) TO_JP.set(ONE[i], [ONE[i + 1]]);
for (const g of MULTI.split(" ")) TO_JP.set(g[0], [...g.slice(1)]);

// 語の中の中国の字体を日本の字体へ直した形を、すべて返す（候補が複数ある字は組み合わせる）
const toJapaneseForms = (word: string): string[] =>
    [...word].reduce<string[]>((acc, ch) => acc.flatMap((a) => (TO_JP.get(ch) ?? [ch]).map((c) => a + c)), [""]);

// コメントか文字列（コメントの中の引用符を文字列の始まりと取り違えないよう、コメントも一緒に拾って素通しする）
const COMMENT_OR_STRING = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;

// 漢字の並びの中の中国の字体を、sourceにある語へ戻す。直した形が1つに決まらない語は触らない。
// 並び全体が無ければ、長い順に一部（2文字以上）で探す（「单价列」の「单价」だけが依頼文にある時）
const fixGlyphWord = (word: string, source: string): string => {
    if (![...word].some((ch) => TO_JP.has(ch)) || source.includes(word)) return word;
    for (let len = word.length; len >= Math.min(2, word.length); len--) {
        for (let i = 0; i + len <= word.length; i++) {
            const part = word.slice(i, i + len);
            if (![...part].some((ch) => TO_JP.has(ch)) || source.includes(part)) continue;
            const hits = toJapaneseForms(part).filter((f) => source.includes(f));
            if (hits.length === 1) return fixGlyphWord(word.slice(0, i), source) + hits[0] + fixGlyphWord(word.slice(i + len), source);
        }
    }
    return word;
};
const fixGlyphRuns = (text: string, source: string): string => text.replace(/[\u4E00-\u9FFF]+/g, (word) => fixGlyphWord(word, source));

const HANGUL = /[\uAC00-\uD7A3]/;
// 比べるために、片仮名を平仮名へそろえる（文字数は変わらない）
const foldKana = (s: string): string => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

// 仮名の表記の違い（「りんご」→「リンゴ」）と、混ざったハングル（「ばなな」→「ばな나」）を、sourceにある語へ戻す。
// 3文字以上の語だけを対象にする（「から」と「カラ」のような短い語は、別の言葉のことがある）。候補が1つに決まらない語は触らない
const fixKanaRuns = (text: string, source: string): string => {
    const folded = foldKana(source);
    return text.replace(/[ぁ-ゖァ-ヶー\uAC00-\uD7A3]{3,}/g, (word) => {
        if (source.includes(word)) return word;
        const chars = [...foldKana(word)];
        // ハングルは「何か仮名1文字」として探す。残りの仮名が2文字以上ある時だけ
        if (chars.filter((c) => !HANGUL.test(c)).length < 2) return word;
        const re = new RegExp("(?=(" + chars.map((c) => HANGUL.test(c) ? "[ぁ-ゖー]" : c).join("") + "))", "g");
        const hits = new Set([...folded.matchAll(re)].map((m) => source.slice(m.index, m.index! + word.length)));
        return hits.size === 1 ? [...hits][0] : word;
    });
};

// 文章（YAMLドラフト）の字体・仮名を、source（依頼文と、部品・列などの実在の名前）にある語へ戻す
export const fixTextGlyphs = (text: string, source: string): string =>
    text && source ? fixKanaRuns(fixGlyphRuns(text, source), source) : text;

// 生成JSの字体・仮名を、source（依頼文・YAML）にある語へ戻す。
// 対象は文字列と、列の名前になるキー（{ 单价: 100 } と row.单价）。キーは字体だけを直す
export const fixChineseGlyphs = (code: string, source: string): string => {
    if (!code || !source) return code;
    let out = "", last = 0;
    const keys = (s: string) => s.replace(/(?<=[{,]\s*|\.)[\u4E00-\u9FFF]+(?=\s*:)|(?<=\.)[\u4E00-\u9FFF]+/g, (w) => fixGlyphRuns(w, source));
    for (const m of code.matchAll(COMMENT_OR_STRING)) {
        out += keys(code.slice(last, m.index)) + (m[0][0] === "/" ? m[0] : fixTextGlyphs(m[0], source));
        last = m.index! + m[0].length;
    }
    return out + keys(code.slice(last));
};
