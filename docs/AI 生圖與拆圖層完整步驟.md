# AI 生圖與拆圖層完整步驟

從零開始，只用 AI 產生一個可以用鏡頭操控的角色。不需要會畫圖，也不需要 Photoshop。

```
① 生原圖（Gemini）→ ② 生部位圖（Gemini / ChatGPT）→ ③ 生表情變化圖（Gemini）
→ ④ 自動拆圖層（npm run split）→ ⑤ 在網頁裡檢查、微調
```

---

## 先選版本

| | 基本版 | 完整版 |
|---|---|---|
| 要生的圖 | 約 10 張 | 約 16 張 |
| 轉頭、抬頭、歪頭、頭髮擺動 | ✓ | ✓ |
| 眨眼、張嘴、微笑 | ✓ | ✓ |
| 眼珠跟著視線轉 | ✗ | ✓ |
| 眉毛上下 | ✗ | ✓ |
| 難度 | 簡單，建議第一次先做這個 | 眼睛零件比較容易失敗，要多試幾次 |

建議先做基本版，確定流程跑得通，再補上完整版需要的 4 張眼睛圖。補完重新拆一次就好。

---

## 準備資料夾

在 L2D 資料夾裡建一個 `art\角色名稱`（例如 `art\my_girl`），之後所有圖都存在這裡。
**檔名很重要**，程式靠檔名判斷這張圖是什麼：

| 檔名 | 內容 | 基本版 | 完整版 |
|---|---|:-:|:-:|
| `master.png` | 原圖 | ✓ | ✓ |
| `face.png` | 沒有五官的臉 | ✓ | ✓ |
| `hair_back.png` | 後髮 | ✓ | ✓ |
| `hair_front.png` | 前髮（瀏海） | ✓ | ✓ |
| `hair_side.png` | 兩側垂下的頭髮 | ✓ | ✓ |
| `neck.png` | 脖子 | ✓ | ✓ |
| `body.png` | 身體＋衣服 | ✓ | ✓ |
| `eye_closed.png` | 閉眼（整張原圖只改眼睛） | ✓ | ✓ |
| `mouth_open.png` | 張嘴（整張原圖只改嘴巴） | ✓ | ✓ |
| `mouth_half.png` | 半開的嘴 | 建議 | 建議 |
| `mouth_smile.png` | 閉嘴微笑 | 建議 | 建議 |
| `mouth_smile_open.png` | 開口笑 | 選用 | 選用 |
| `eye_white.png` | 眼白 | | ✓ |
| `iris.png` | 眼珠 | | ✓ |
| `lash_upper.png` | 睫毛、眼線 | | ✓ |
| `brow.png` | 眉毛 | | ✓ |
| `ahoge.png` | 呆毛 | 選用 | 選用 |
| `ribbon.png` | 胸前蝴蝶結、領帶（會晃） | 選用 | 選用 |
| `ear.png` | 耳朵（如果有露出來） | 選用 | 選用 |

成對的東西（兩隻眼睛、兩邊側髮、兩條眉毛）**畫在同一張就好**，程式會自動切成左右。

---

## 生圖的共同規則（每一張都適用）

1. **一律上傳 `master.png` 當參考圖**，不要拿上一張的結果接著改。這樣錯誤不會一張一張累積。
2. 部位圖用**純綠色背景 `#00FF00`**；表情變化圖保持原圖的灰色背景。
3. 角色身上如果有綠色（綠眼睛、綠衣服），把提示詞裡的 `#00FF00` 全部換成洋紅色 `#FF00FF`。程式會自動偵測背景顏色。
4. 下載**原始解析度的 PNG**，不要截圖、不要裁切。
5. 一張不滿意就重生，只換那一張，其他不用重做。
6. 位置、大小有一點偏差沒關係，程式會自動對齊（大約能處理上下左右 10%、大小 12% 以內的偏差）。

### 用哪個 AI

| 工作 | 首選 | 備案 |
|---|---|---|
| 原圖 | Gemini（Nano Banana） | ChatGPT |
| 部位圖（綠背景） | Gemini | ChatGPT。如果 Gemini 一直把別的東西畫進去，換 ChatGPT 試試 |
| 表情變化圖（只改嘴、眼） | **Gemini**（最能保持其他地方不變） | ChatGPT 比較容易改到別的地方，吻合度低時換回 Gemini |
| 檢查結果、解決問題 | Claude（把拆圖的輸出訊息或截圖貼給它） | |

Gemini 的圖可能在右下角有浮水印。程式會把遠離角色的小碎點自動清掉，但最好讓角色周圍留白（原圖提示詞已經寫了）。

---

## ① 原圖 `master.png`

決定整個角色的品質，可以多生幾張挑最好的。

```
Waist-up anime character illustration designed to be split into layers for 2D rigging (Live2D style).

Character: [描述你的角色，例如：a cheerful girl with long silver hair, red eyes,
black hoodie over a white shirt, small star hair clip].

Pose: front-facing, looking straight at the viewer, perfectly symmetrical, head upright,
shoulders level, arms relaxed down at the sides and slightly away from the torso.
Face: eyes fully open, mouth closed, calm neutral expression, eyebrows visible.
Hair: front bangs that do NOT cover the eyes, clearly separated side locks hanging in front of the
shoulders, back hair visible behind the shoulders and neck.
Style: clean crisp line art, cel shading with soft gradients, highly detailed hair and eyes.
Background: plain flat light gray (#D9D9D9), no shadows, no text, no props, no frame.
Composition: character centered with generous empty margin on all sides, nothing cropped.
Portrait 2:3, highest resolution.
```

✅ 檢查：正面且左右對稱、前髮沒蓋到眼睛、手沒擋到身體、頭髮一束一束分得清楚、背景是平的灰色。

---

## ② 部位圖（綠色背景）

每張都上傳 `master.png`，貼上對應的提示詞。所有部位圖共用這段結尾，**每次都要接在後面**：

```
Keep the exact same canvas size, character position, scale, colors, line style and shading
as the reference image. Everything else must be pure flat green (#00FF00). No shadows on the background.
```

### `face.png`：沒有五官的臉

基本版：
```
Show ONLY the head skin of this character as a blank face: remove all hair completely, and remove
the eyes and the mouth, replacing them with smooth skin. Keep the eyebrows, nose and blush.
Draw the complete forehead and the top of the head that were hidden under the hair.
Keep the ears. Remove the neck and body.
```
完整版：把 `Keep the eyebrows, nose and blush.` 改成 `Also remove the eyebrows. Keep the nose and blush.`

✅ 檢查：完全沒有頭髮、看不到眼睛和嘴巴、額頭完整。

### `hair_back.png`：後髮
```
Show ONLY the back hair of this character: the part of the hair that is behind the head, neck and
shoulders. Remove the face, the body, the front bangs and the side locks completely.
Draw the back hair as one complete shape, including the parts that were hidden behind the head and body.
```

### `hair_front.png`：前髮
```
Show ONLY the front bangs and the top of the hair that covers the top of the head.
Remove the face, eyes, side locks, back hair and body completely.
```

### `hair_side.png`：側髮
```
Show ONLY the two side locks of hair that hang down in front of the shoulders on the left and right
of the face. Remove the face, bangs, back hair and body completely. Draw each lock as a complete
strand, including the parts that were hidden.
```

### `neck.png`：脖子
```
Show ONLY the neck of this character, drawn complete from below the chin down to where it enters the
collar, including the part normally hidden under the chin. Remove the head, hair, body and clothes.
```

### `body.png`：身體
```
Show ONLY the body and clothes of this character from the shoulders down. Remove the head, the neck
and all of the hair, and draw the shoulders and clothes that were hidden under the hair.
[如果有另外生 ribbon.png，加上：Remove the ribbon/tie on the chest and draw the clothes underneath.]
```

### 選用：`ahoge.png`、`ribbon.png`、`ear.png`
```
Show ONLY the [ahoge (the single hair strand sticking up on top of the head) / ribbon on the chest
including its hanging tails / two ears]. Remove everything else.
```

### 完整版才需要：眼睛和眉毛

```
eye_white.png：
Show ONLY the whites of both eyes as complete almond shapes: no iris, no pupil, no eyelashes,
no eyelids, no skin. Just the two white eye shapes in their exact positions.
```
```
iris.png：
Show ONLY the two irises with pupils and highlights, each drawn as a COMPLETE oval, including the
parts normally hidden under the eyelids. No eye whites, no eyelashes, no skin.
```
```
lash_upper.png：
Show ONLY the eyelashes and eyelines of both eyes (upper lash line and lower lash line).
No eye whites, no irises, no skin.
```
```
brow.png：
Show ONLY the two eyebrows. Remove everything else.
```

---

## ③ 表情變化圖（灰色背景）

**上傳 `master.png`**，只改一個地方。這幾張**不要**用綠背景，保持跟原圖一模一樣：

```
Edit this image: change ONLY [下面選一個]. Everything else — hair, face shape, eyes, body, colors,
line style, background, canvas size and position — must stay exactly identical.
```

| 檔名 | 填入 |
|---|---|
| `eye_closed.png` | `the eyes: close both eyes gently, like peacefully sleeping (closed eyelids with lashes)` |
| `mouth_open.png` | `the mouth: open it wide as if saying "ah", showing the upper teeth, tongue and the inside of the mouth` |
| `mouth_half.png` | `the mouth: open it slightly, as if in the middle of speaking` |
| `mouth_smile.png` | `the mouth: a gentle closed-mouth smile` |
| `mouth_smile_open.png` | `the mouth: a happy open smile showing the upper teeth` |

✅ 檢查：拿它跟原圖快速切換比較，除了嘴巴或眼睛，其他地方都不該變。頭髮或臉型變了就重生。

---

## ④ 自動拆圖層

在 L2D 資料夾開終端機：

```powershell
npm run split -- art\my_girl my_girl
```

程式會依序做這些事：去掉綠背景 → 每張部位圖自動對齊原圖 → 看得到的地方換回原圖像素，讓顏色一致 → 從表情變化圖切出嘴巴和眼睛 → 自動匯入成模型。

**看輸出的「吻合度」**：

| 部位 | 正常的吻合度 |
|---|---|
| 前髮、身體、側髮、蝴蝶結、眼珠、睫毛 | 60% 以上 |
| 臉、後髮、脖子、眼白（在原圖裡大部分被蓋住） | 30%–50% 也正常 |
| 表情變化圖 | 70% 以上 |

接著打開 `art\my_girl\_preview.png`，這是把拆好的圖層疊回去的樣子，應該要跟原圖幾乎一樣。

重新拆一次（例如換了某張圖）時，要加上 `--force` 才會覆蓋舊模型。**注意：這會蓋掉你在網頁裡調過的設定。**

```powershell
npm run split -- art\my_girl my_girl --force
```

---

## ⑤ 在網頁裡檢查、微調

1. 執行 `npm run dev`，用 Chrome 打開 http://localhost:5173 ，在「選擇模型」選 `my_girl`。
2. 關掉「待機動作」，用滑桿測試：轉頭、抬頭、眨眼、張嘴。
3. 打開「綁骨輔助線」：黃色橢圓要剛好框住臉，藍框要框住眼睛。
4. 用「綁骨調整」的滑桿調轉頭幅度、立體深度；展開「圖層」可以調每一層的前後深度。
5. 滿意後按「儲存到 model.json」，再開鏡頭試試看。

---

## 問題排解

| 看到的問題 | 原因 | 怎麼做 |
|---|---|---|
| 某個部位吻合度很低（< 25%），疊回去位置不對 | AI 把構圖改太多，或畫成不同角色 | 重生那一張，提示詞強調 *exact same position and scale* |
| 部位邊緣有綠邊 | 背景不是純綠，或角色本身有綠色 | 重生並強調 *pure flat #00FF00*；角色有綠色就改用 `#FF00FF` |
| 部位裡混進不該有的東西（例如後髮圖裡有臉） | AI 沒把其他東西拿乾淨 | 重生，在提示詞加上 *Remove X completely* |
| 轉頭時露出破洞 | 被遮住的部分沒畫完整（例如額頭、脖子上方） | 重生那個部位，強調 *including the parts that were hidden* |
| 眨眼時看到兩層眼睛 | 基本版的 face.png 還留著眼睛 | 重生 face.png，確定眼睛已經拿掉 |
| 完整版出現兩組眉毛 | face.png 沒有拿掉眉毛 | 用完整版的 face 提示詞重生 |
| 嘴巴切換時周圍皮膚顏色會閃 | 嘴型圖的膚色跟原圖不同 | 重生那張嘴型圖 |
| 輸出說「找不到嘴巴改變的地方」 | 嘴型圖跟原圖幾乎一樣 | 重生，讓嘴巴的變化明顯一點 |
| 眼珠被切掉一塊 | 眼白對齊偏了 | 重生 `eye_white.png`；或先刪掉眼白、眼珠、睫毛、眉毛這 4 張，改用基本版 |
| 多出原圖沒有的東西（例如原圖沒有呆毛，AI 還是畫了一根） | 叫 AI 畫原圖沒有的部位，它會自己編一個 | 原圖沒有的部位就不要生；已經生了就把那張移到 `_unused` 資料夾 |
| 臉的圖裡也畫了耳朵（獸耳常見） | AI 把耳朵當成臉的一部分 | 有 `ear.png` 的話工具會自動從臉上挖掉，不用重生 |
| 眉毛顏色跟原圖不同（例如銀髮變棕眉） | AI 用了「一般眉毛」的顏色 | 工具會自動改成原圖的眉色，不用重生 |
| 後髮比原圖多、臉多畫了人耳、脖子圖連下巴一起畫 | AI 自己加的 | 工具會照原圖的輪廓裁掉，不用重生 |
| 脖子被衣領內側蓋住 | 身體圖畫出了衣領裡面 | 工具會把脖子放在身體前面，不用重生 |

拿不定主意時，把 `npm run split` 的整段輸出和 `_preview.png` 給 Claude 看，請它判斷要重生哪一張（說法範例見 [README](../README.md#遇到問題怎麼跟-claudegemini-合作)）。
