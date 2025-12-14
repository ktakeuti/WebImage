import { useState, useRef, useEffect } from 'react'
import './App.css'

// TensorFlow.jsの動的インポート（エラーハンドリング付き）
let cocoSsd: any = null
let tfjsLoaded = false

const loadTensorFlow = async () => {
  if (tfjsLoaded && cocoSsd) {
    return cocoSsd
  }
  
  try {
    console.log('TensorFlow.jsをロード中...')
    await import('@tensorflow/tfjs')
    console.log('TensorFlow.jsのロードが完了しました')
    
    const cocoSsdModule = await import('@tensorflow-models/coco-ssd')
    cocoSsd = cocoSsdModule
    tfjsLoaded = true
    console.log('COCO-SSDモジュールのロードが完了しました')
    return cocoSsd
  } catch (error) {
    console.error('TensorFlow.jsのロードに失敗しました:', error)
    throw error
  }
}

interface ImageItem {
  id: string
  url: string
  file: File
  dataUrl?: string
}

const STORE_NAME = 'images'
const DB_VERSION = 1
const USERS_STORAGE_KEY = 'imageCatalogUsers'
const CURRENT_USER_KEY = 'currentUser'

// ユーザーリストの管理
const getUsers = (): string[] => {
  const users = localStorage.getItem(USERS_STORAGE_KEY)
  return users ? JSON.parse(users) : []
}

const addUser = (username: string): void => {
  const users = getUsers()
  if (!users.includes(username)) {
    users.push(username)
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users))
  }
}

const getCurrentUser = (): string | null => {
  return localStorage.getItem(CURRENT_USER_KEY)
}

const setCurrentUser = (username: string | null): void => {
  if (username) {
    localStorage.setItem(CURRENT_USER_KEY, username)
  } else {
    localStorage.removeItem(CURRENT_USER_KEY)
  }
}

// ユーザーIDに基づいてDB名を生成
const getDBName = (userId: string): string => {
  return `ImageCatalogDB_${userId}`
}

// IndexedDBの初期化（ユーザーIDを受け取る）
const initDB = (userId: string): Promise<IDBDatabase> => {
  const DB_NAME = getDBName(userId)
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
  })
}

// 画像をIndexedDBに保存
const saveImageToDB = async (image: ImageItem, userId: string): Promise<void> => {
  const db = await initDB(userId)
  return new Promise((resolve, reject) => {
    const fileReader = new FileReader()
    fileReader.onload = () => {
      const transaction = db.transaction([STORE_NAME], 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      const imageData = {
        id: image.id,
        name: image.file.name,
        type: image.file.type,
        dataUrl: fileReader.result as string,
        timestamp: Date.now(),
      }
      store.put(imageData)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    }
    fileReader.onerror = () => reject(fileReader.error)
    fileReader.readAsDataURL(image.file)
  })
}

// IndexedDBから全画像を読み込み
const loadImagesFromDB = async (userId: string): Promise<ImageItem[]> => {
  const db = await initDB(userId)
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readonly')
    const store = transaction.objectStore(STORE_NAME)
    const request = store.getAll()

    request.onsuccess = () => {
      const images: ImageItem[] = request.result.map((item: any) => {
        // dataUrlからBlobを作成
        const byteString = atob(item.dataUrl.split(',')[1])
        const mimeString = item.dataUrl.split(',')[0].split(':')[1].split(';')[0]
        const ab = new ArrayBuffer(byteString.length)
        const ia = new Uint8Array(ab)
        for (let i = 0; i < byteString.length; i++) {
          ia[i] = byteString.charCodeAt(i)
        }
        const blob = new Blob([ab], { type: mimeString })
        const file = new File([blob], item.name, { type: item.type })
        const url = URL.createObjectURL(blob)

        return {
          id: item.id,
          url,
          file,
          dataUrl: item.dataUrl,
        }
      })
      resolve(images)
    }

    request.onerror = () => reject(request.error)
  })
}

// IndexedDBから画像を削除
const deleteImageFromDB = async (id: string, userId: string): Promise<void> => {
  const db = await initDB(userId)
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readwrite')
    const store = transaction.objectStore(STORE_NAME)
    store.delete(id)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
}

// RGBから色名を取得
const getColorName = (r: number, g: number, b: number): string => {
  // 主要な色の判定
  if (r > 200 && g > 200 && b < 100) return '黄色'
  if (r > 200 && g < 100 && b < 100) return '赤'
  if (r < 100 && g > 200 && b < 100) return '緑'
  if (r < 100 && g < 100 && b > 200) return '青'
  if (r > 200 && g > 150 && b < 100) return 'オレンジ'
  if (r > 150 && g < 100 && b > 150) return '紫'
  if (r > 200 && g < 150 && b > 200) return 'ピンク'
  if (r > 180 && g > 180 && b > 180) return '白'
  if (r < 80 && g < 80 && b < 80) return '黒'
  if (Math.abs(r - g) < 30 && Math.abs(g - b) < 30) {
    if (r > 150) return '明るいグレー'
    if (r < 100) return '暗いグレー'
    return 'グレー'
  }
  if (r > g && r > b) return '赤みがかった'
  if (g > r && g > b) return '緑みがかった'
  if (b > r && b > g) return '青みがかった'
  return '色とりどりの'
}

// 季節感を判定
const getSeasonMood = (r: number, g: number, b: number, brightness: number, saturation: number): string => {
  // 暖色系で明るい → 秋
  if (r > 180 && g > 120 && b < 120 && brightness > 0.5) {
    return '秋'
  }
  // 緑が多く明るい → 春・夏
  if (g > 150 && brightness > 0.6) {
    return saturation > 0.5 ? '夏' : '春'
  }
  // 青が多く明るい → 夏
  if (b > 150 && g > 100 && brightness > 0.6) {
    return '夏'
  }
  // 暗い → 冬
  if (brightness < 0.4) {
    return '冬'
  }
  // 暖色系 → 秋
  if (r > g && r > b) {
    return '秋'
  }
  return ''
}

// 画像の色情報を分析
const analyzeImageColors = (imageUrl: string): Promise<{ r: number; g: number; b: number; brightness: number; saturation: number; colorName: string; season: string }> => {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('Canvas context not available'))
        return
      }
      
      canvas.width = img.width
      canvas.height = img.height
      ctx.drawImage(img, 0, 0)
      
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const data = imageData.data
      
      let r = 0, g = 0, b = 0
      const pixelCount = data.length / 4
      
      // 平均色を計算
      for (let i = 0; i < data.length; i += 4) {
        r += data[i]
        g += data[i + 1]
        b += data[i + 2]
      }
      
      r = Math.floor(r / pixelCount)
      g = Math.floor(g / pixelCount)
      b = Math.floor(b / pixelCount)
      
      // 明るさを計算
      const brightness = (r + g + b) / 3 / 255
      
      // 彩度を計算
      const max = Math.max(r, g, b) / 255
      const min = Math.min(r, g, b) / 255
      const saturation = max === 0 ? 0 : (max - min) / max
      
      const colorName = getColorName(r, g, b)
      const season = getSeasonMood(r, g, b, brightness, saturation)
      
      resolve({ r, g, b, brightness, saturation, colorName, season })
    }
    img.onerror = () => reject(new Error('Failed to load image'))
    img.src = imageUrl
  })
}

// 画像認識モデル（シングルトン）
let detectionModel: any = null
let modelLoading = false

// 画像認識モデルをロード
const loadDetectionModel = async (): Promise<any> => {
  if (detectionModel) {
    return detectionModel
  }
  
  if (modelLoading) {
    // モデルがロード中の場合、待機
    console.log('モデルがロード中です。待機します...')
    while (modelLoading) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (detectionModel) {
      return detectionModel
    }
  }
  
  modelLoading = true
  try {
    // まずTensorFlow.jsをロード
    const cocoSsdModule = await loadTensorFlow()
    
    console.log('COCO-SSDモデルをロード中...（初回は時間がかかります）')
    detectionModel = await cocoSsdModule.load()
    console.log('COCO-SSDモデルのロードが完了しました')
    return detectionModel
  } catch (error) {
    console.error('モデルロードエラー:', error)
    modelLoading = false
    throw error
  } finally {
    modelLoading = false
  }
}


// 物体名を日本語に変換
const translateObjectToJapanese = (object: string): string => {
  const translations: { [key: string]: string } = {
    'person': '人',
    'bicycle': '自転車',
    'car': '車',
    'motorcycle': 'バイク',
    'airplane': '飛行機',
    'bus': 'バス',
    'train': '電車',
    'truck': 'トラック',
    'boat': 'ボート',
    'traffic light': '信号機',
    'fire hydrant': '消火栓',
    'stop sign': '止まれの標識',
    'parking meter': 'パーキングメーター',
    'bench': 'ベンチ',
    'bird': '鳥',
    'cat': '猫',
    'dog': '犬',
    'horse': '馬',
    'sheep': '羊',
    'cow': '牛',
    'elephant': '象',
    'bear': '熊',
    'zebra': 'シマウマ',
    'giraffe': 'キリン',
    'backpack': 'リュック',
    'umbrella': '傘',
    'handbag': 'ハンドバッグ',
    'tie': 'ネクタイ',
    'suitcase': 'スーツケース',
    'frisbee': 'フリスビー',
    'skis': 'スキー',
    'snowboard': 'スノーボード',
    'sports ball': 'ボール',
    'kite': '凧',
    'baseball bat': 'バット',
    'baseball glove': 'グローブ',
    'skateboard': 'スケートボード',
    'surfboard': 'サーフボード',
    'tennis racket': 'テニスラケット',
    'bottle': 'ボトル',
    'wine glass': 'ワイングラス',
    'cup': 'カップ',
    'fork': 'フォーク',
    'knife': 'ナイフ',
    'spoon': 'スプーン',
    'bowl': 'ボウル',
    'banana': 'バナナ',
    'apple': 'リンゴ',
    'sandwich': 'サンドイッチ',
    'orange': 'オレンジ',
    'broccoli': 'ブロッコリー',
    'carrot': 'ニンジン',
    'hot dog': 'ホットドッグ',
    'pizza': 'ピザ',
    'donut': 'ドーナツ',
    'cake': 'ケーキ',
    'chair': '椅子',
    'couch': 'ソファ',
    'potted plant': '鉢植え',
    'bed': 'ベッド',
    'dining table': 'テーブル',
    'toilet': 'トイレ',
    'tv': 'テレビ',
    'laptop': 'ノートパソコン',
    'mouse': 'マウス',
    'remote': 'リモコン',
    'keyboard': 'キーボード',
    'cell phone': '携帯電話',
    'microwave': '電子レンジ',
    'oven': 'オーブン',
    'toaster': 'トースター',
    'sink': 'シンク',
    'refrigerator': '冷蔵庫',
    'book': '本',
    'clock': '時計',
    'vase': '花瓶',
    'scissors': 'はさみ',
    'teddy bear': 'テディベア',
    'hair drier': 'ドライヤー',
    'toothbrush': '歯ブラシ',
    'tree': '木',
    'flower': '花',
    'grass': '草',
    'sky': '空',
    'mountain': '山',
    'ocean': '海',
    'water': '水',
    'beach': 'ビーチ',
    'building': '建物',
    'house': '家',
    'street': '通り',
  }
  
  return translations[object.toLowerCase()] || object
}

// 物体の組み合わせからシーンを推測
const inferScene = (objects: string[], colorName: string, season: string): string => {
  const objectSet = new Set(objects.map(o => o.toLowerCase()))
  
  // 秋のシーン
  if (season === '秋' || colorName === '黄色' || colorName === 'オレンジ' || colorName === '赤') {
    if (objectSet.has('tree')) {
      if (colorName === '黄色') return '黄色い銀杏の木'
      if (colorName === 'オレンジ' || colorName === '赤') return '紅葉した木々'
      return '秋の木々'
    }
    if (objectSet.has('person') && objectSet.has('building')) {
      return '秋のお祭りの準備'
    }
    if (objectSet.has('person')) {
      return '秋の散歩'
    }
  }
  
  // 春のシーン
  if (season === '春' || (objectSet.has('flower') && colorName.includes('ピンク'))) {
    if (objectSet.has('flower') && objectSet.has('tree')) {
      return '桜の木と花'
    }
    if (objectSet.has('flower')) {
      return '春の花々'
    }
    if (objectSet.has('person') && objectSet.has('grass')) {
      return '春のピクニック'
    }
  }
  
  // 夏のシーン
  if (season === '夏' || objectSet.has('beach') || objectSet.has('ocean')) {
    if (objectSet.has('beach') && objectSet.has('person')) {
      return '夏のビーチ'
    }
    if (objectSet.has('ocean')) {
      return '夏の海'
    }
    if (objectSet.has('person') && colorName === '青') {
      return '夏の空の下'
    }
  }
  
  // 冬のシーン
  if (season === '冬' || colorName === '白' || colorName === '暗いグレー') {
    if (objectSet.has('tree') && colorName === '白') {
      return '雪に覆われた木々'
    }
    if (objectSet.has('person') && colorName === '白') {
      return '雪景色の中の人々'
    }
  }
  
  // 動物のシーン
  if (objectSet.has('dog') || objectSet.has('cat')) {
    if (objectSet.has('dog') && objectSet.has('person')) {
      return `${colorName}の背景で散歩する犬と人`
    }
    if (objectSet.has('cat')) {
      return `${colorName}の背景の猫`
    }
  }
  
  // 街のシーン
  if (objectSet.has('car') || objectSet.has('bus') || objectSet.has('building')) {
    if (objectSet.has('car') && objectSet.has('person')) {
      return `${colorName}の街並みと車`
    }
    if (objectSet.has('building') && objectSet.has('person')) {
      return `${colorName}の建物と人々`
    }
  }
  
  // 自然のシーン
  if (objectSet.has('tree') && objectSet.has('grass')) {
    return `${colorName}の木々と草`
  }
  if (objectSet.has('mountain')) {
    return `${colorName}の山々`
  }
  
  // デフォルト
  if (objects.length > 0) {
    const mainObject = translateObjectToJapanese(objects[0])
    return `${colorName}の${mainObject}`
  }
  
  return `${colorName}の風景`
}

// 検出された物体からプロンプトを生成
const generatePromptFromObjects = (objects: string[], colorData: { brightness: number; saturation: number; colorName: string; season: string }): string => {
  const { brightness, saturation, colorName, season } = colorData
  
  // シーンを推測
  const scene = inferScene(objects, colorName, season)
  
  // 雰囲気を追加
  let atmosphere = ''
  if (brightness > 0.7 && saturation > 0.6) {
    atmosphere = '明るく鮮やかな'
  } else if (brightness > 0.7) {
    atmosphere = '明るく穏やかな'
  } else if (brightness < 0.3) {
    atmosphere = '暗く静かな'
  } else if (saturation > 0.6) {
    atmosphere = '鮮やかで活気のある'
  } else {
    atmosphere = '落ち着いた'
  }
  
  // 時間帯を推測
  let timeOfDay = ''
  if (brightness > 0.7) {
    timeOfDay = '昼間の'
  } else if (brightness < 0.4) {
    timeOfDay = '夜の'
  } else {
    timeOfDay = '夕方の'
  }
  
  // 季節情報を追加
  let seasonText = ''
  if (season) {
    seasonText = `${season}の`
  }
  
  // プロンプトを構築
  if (objects.length === 0) {
    return `${timeOfDay}${seasonText}${atmosphere}${scene}が写っている`
  }
  
  // 物体がある場合、より詳細な描写
  const objectDescriptions = objects.map(obj => {
    const japanese = translateObjectToJapanese(obj)
    return japanese
  }).join('、')
  
  return `${timeOfDay}${seasonText}${atmosphere}${scene}。${objectDescriptions}が見える`
}

// プロンプトから音楽パラメータを生成
const promptToMusicParams = (prompt: string, colorData: { r: number; g: number; b: number; brightness: number; saturation: number; colorName?: string; season?: string }) => {
  const { r, g, b, brightness, saturation } = colorData
  
  // プロンプトのキーワードから音楽スタイルを決定
  let tempo = 60 + brightness * 120 // 基本テンポ
  let waveform: OscillatorType = saturation > 0.5 ? 'sine' : 'triangle'
  let complexity = 1 // メロディーの複雑さ
  
  // キーワードによる調整
  if (prompt.includes('bright') || prompt.includes('cheerful') || prompt.includes('energetic')) {
    tempo += 20
    waveform = 'sine'
    complexity = 1.2
  }
  if (prompt.includes('dark') || prompt.includes('mysterious')) {
    tempo -= 20
    waveform = 'triangle'
    complexity = 0.8
  }
  if (prompt.includes('calm') || prompt.includes('peaceful') || prompt.includes('gentle')) {
    tempo -= 10
    complexity = 0.9
  }
  if (prompt.includes('vibrant')) {
    tempo += 15
    complexity = 1.3
  }
  
  // 物体の種類による調整
  const animalKeywords = ['dog', 'cat', 'bird', 'horse', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']
  const natureKeywords = ['tree', 'flower', 'grass', 'sky', 'mountain', 'ocean', 'water', 'beach']
  const urbanKeywords = ['car', 'bus', 'truck', 'motorcycle', 'bicycle', 'building', 'house', 'street']
  
  if (animalKeywords.some(k => prompt.toLowerCase().includes(k))) {
    tempo += 10
    complexity = 1.1
  }
  if (natureKeywords.some(k => prompt.toLowerCase().includes(k))) {
    tempo -= 5
    waveform = 'sine'
  }
  if (urbanKeywords.some(k => prompt.toLowerCase().includes(k))) {
    tempo += 15
    complexity = 1.2
  }
  
  return {
    tempo: Math.max(40, Math.min(200, tempo)),
    waveform,
    complexity,
    r,
    g,
    b,
    brightness,
    saturation
  }
}

// AI音楽生成クラス（Replicate MusicGenを使用）
class MusicGenerator {
  private audioElement: HTMLAudioElement | null = null
  private isPlaying = false
  private currentAudioUrl: string | null = null

  constructor() {
    // 初期化処理なし
  }

  async generateMusic(colorData: { r: number; g: number; b: number; brightness: number; saturation: number; colorName?: string; season?: string }, prompt?: string, duration?: number): Promise<void> {
    if (!prompt || prompt.trim() === '') {
      throw new Error('プロンプトが必要です')
    }

    // 既存の音楽を停止
    this.stop()

    try {
      console.log('AI音楽生成を開始...', { prompt, duration })
      
      // バックエンドプロキシ経由で音楽を生成
      let response
      try {
        response = await fetch('http://localhost:3001/api/generate-music', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prompt, duration: duration || 10 }),
        })
      } catch (fetchError) {
        console.error('Fetchエラー:', fetchError)
        throw new Error(`サーバーに接続できません。バックエンドサーバー（ポート3001）が起動しているか確認してください。\n\nエラー: ${fetchError instanceof Error ? fetchError.message : String(fetchError)}`)
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || `サーバーエラー: ${response.status}`)
      }

      const data = await response.json()
      const audioUrl = data.audioUrl

      if (!audioUrl) {
        throw new Error('音楽URLが取得できませんでした')
      }

      console.log('生成された音楽URL:', audioUrl)

      // 音楽を再生
      await this.playAudio(audioUrl)
      
    } catch (error) {
      console.error('AI音楽生成エラー:', error)
      throw error
    }
  }

  private async playAudio(audioUrl: string): Promise<void> {
    return new Promise((resolve, reject) => {
      // 既存のオーディオ要素を削除
      if (this.audioElement) {
        this.audioElement.pause()
        this.audioElement = null
      }

      // 新しいオーディオ要素を作成
      const audio = new Audio(audioUrl)
      this.audioElement = audio
      this.currentAudioUrl = audioUrl
      this.isPlaying = true

      audio.onloadeddata = () => {
        console.log('音楽の読み込みが完了しました')
        audio.play().then(() => {
          console.log('音楽の再生を開始しました')
          resolve()
        }).catch(reject)
      }

      audio.onended = () => {
        console.log('音楽の再生が終了しました')
        this.isPlaying = false
        this.audioElement = null
        this.currentAudioUrl = null
        // 再生終了イベントを発火
        window.dispatchEvent(new CustomEvent('music-ended'))
      }

      audio.onerror = (e) => {
        console.error('音楽の再生エラー:', e)
        this.isPlaying = false
        this.audioElement = null
        this.currentAudioUrl = null
        reject(new Error('音楽の再生に失敗しました'))
      }

      // CORSエラーを回避するため、crossOriginを設定
      audio.crossOrigin = 'anonymous'
    })
  }

  stop() {
    if (this.audioElement) {
      this.audioElement.pause()
      this.audioElement.currentTime = 0
      this.audioElement = null
    }
    this.isPlaying = false
    this.currentAudioUrl = null
  }

  getIsPlaying(): boolean {
    return this.isPlaying
  }
}

// ログイン画面コンポーネント
interface LoginProps {
  onLogin: (username: string) => void
}

function Login({ onLogin }: LoginProps) {
  const [username, setUsername] = useState('')
  const [isNewUser, setIsNewUser] = useState(false)
  const [error, setError] = useState('')
  const users = getUsers()

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!username.trim()) {
      setError('ユーザー名を入力してください')
      return
    }

    if (isNewUser) {
      // 新規ユーザー登録
      addUser(username.trim())
      onLogin(username.trim())
    } else {
      // 既存ユーザーログイン
      if (users.includes(username.trim())) {
        onLogin(username.trim())
      } else {
        setError('ユーザーが見つかりません')
      }
    }
  }

  return (
    <div className="login-container">
      <div className="login-box">
        <h1>画像カタログ</h1>
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="username">ユーザー名</label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="ユーザー名を入力"
              autoFocus
            />
          </div>
          {error && <div className="error-message">{error}</div>}
          <div className="form-actions">
            <button type="submit" className="login-button">
              {isNewUser ? '新規登録' : 'ログイン'}
            </button>
            <button
              type="button"
              className="toggle-button"
              onClick={() => {
                setIsNewUser(!isNewUser)
                setError('')
              }}
            >
              {isNewUser ? '既存ユーザーでログイン' : '新規ユーザー登録'}
            </button>
          </div>
        </form>
        {users.length > 0 && (
          <div className="user-list">
            <p>登録済みユーザー:</p>
            <ul>
              {users.map((user) => (
                <li key={user} onClick={() => setUsername(user)}>
                  {user}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

// メインアプリコンポーネント
function ImageCatalog({ userId }: { userId: string }) {
  const [images, setImages] = useState<ImageItem[]>([])
  const [loading, setLoading] = useState(true)
  const [generatingMusic, setGeneratingMusic] = useState<string | null>(null)
  const [generatedPrompts, setGeneratedPrompts] = useState<{ [key: string]: string }>({})
  const [analyzingImages, setAnalyzingImages] = useState<{ [key: string]: boolean }>({})
  const [editingPrompts, setEditingPrompts] = useState<{ [key: string]: string }>({}) // 編集中のプロンプト
  const [isEditingPrompt, setIsEditingPrompt] = useState<{ [key: string]: boolean }>({}) // 編集モードかどうか
  const [playingMusic, setPlayingMusic] = useState<{ [key: string]: boolean }>({}) // 音楽再生中かどうか
  const fileInputRef = useRef<HTMLInputElement>(null)
  const musicGeneratorRef = useRef<MusicGenerator | null>(null)

  useEffect(() => {
    musicGeneratorRef.current = new MusicGenerator()
    
    // 音楽再生終了イベントをリッスン
    const handleMusicEnded = () => {
      setPlayingMusic({})
    }
    
    window.addEventListener('music-ended', handleMusicEnded)
    
    return () => {
      if (musicGeneratorRef.current) {
        musicGeneratorRef.current.stop()
      }
      window.removeEventListener('music-ended', handleMusicEnded)
    }
  }, [])

  // アプリ起動時にIndexedDBから画像を読み込む
  useEffect(() => {
    const loadImages = async () => {
      try {
        const savedImages = await loadImagesFromDB(userId)
        setImages(savedImages)
      } catch (error) {
        console.error('画像の読み込みに失敗しました:', error)
      } finally {
        setLoading(false)
      }
    }
    loadImages()
  }, [userId])

  // 画像をリサイズしてBase64に変換（最大幅512px、品質0.7）
  const imageToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('Canvas context not available'))
          return
        }
        
        // 最大サイズを512pxに制限（さらに小さく）
        const maxWidth = 512
        const maxHeight = 512
        let width = img.width
        let height = img.height
        
        if (width > maxWidth || height > maxHeight) {
          if (width > height) {
            height = (height * maxWidth) / width
            width = maxWidth
          } else {
            width = (width * maxHeight) / height
            height = maxHeight
          }
        }
        
        canvas.width = width
        canvas.height = height
        
        // 画像を描画
        ctx.drawImage(img, 0, 0, width, height)
        
        // JPEG形式でBase64に変換（品質0.7に下げる）
        const dataUrl = canvas.toDataURL('image/jpeg', 0.7)
        const base64 = dataUrl.split(',')[1]
        
        // Base64データのサイズを確認（デバッグ用）
        const sizeInMB = (base64.length * 3) / 4 / 1024 / 1024
        console.log(`画像サイズ: ${width}x${height}, Base64サイズ: ${sizeInMB.toFixed(2)}MB`)
        
        if (sizeInMB > 5) {
          console.warn('画像サイズが大きすぎます。さらに圧縮します...')
          // さらに小さくリサイズ
          const smallerSize = 256
          const smallerWidth = width > height ? smallerSize : (width * smallerSize) / height
          const smallerHeight = height > width ? smallerSize : (height * smallerSize) / width
          
          canvas.width = smallerWidth
          canvas.height = smallerHeight
          ctx.drawImage(img, 0, 0, smallerWidth, smallerHeight)
          
          const smallerDataUrl = canvas.toDataURL('image/jpeg', 0.6)
          const smallerBase64 = smallerDataUrl.split(',')[1]
          const smallerSizeInMB = (smallerBase64.length * 3) / 4 / 1024 / 1024
          console.log(`圧縮後サイズ: ${smallerWidth}x${smallerHeight}, Base64サイズ: ${smallerSizeInMB.toFixed(2)}MB`)
          resolve(smallerBase64)
        } else {
          resolve(base64)
        }
      }
      img.onerror = () => reject(new Error('Failed to load image'))
      
      const reader = new FileReader()
      reader.onload = () => {
        img.src = reader.result as string
      }
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
  }

  // 画像解析を実行
  const analyzeImage = async (imageId: string, imageFile: File, regenerate: boolean = false) => {
    setAnalyzingImages(prev => ({ ...prev, [imageId]: true }))
    try {
      console.log('画像解析を開始...', imageId, regenerate ? '(再生成)' : '')
      
      // 画像をBase64に変換
      const imageBase64 = await imageToBase64(imageFile)
      
      // サーバーに送信して解析（タイムアウト: 90秒）
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 90000) // 90秒
      
      let response
      try {
        response = await fetch('http://localhost:3001/api/analyze-image', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ imageBase64, regenerate }),
          signal: controller.signal,
        })
      } catch (fetchError) {
        clearTimeout(timeoutId)
        if (fetchError instanceof Error && fetchError.name === 'AbortError') {
          throw new Error('画像解析がタイムアウトしました（90秒）')
        }
        // fetchエラーの場合、サーバーが起動していない可能性が高い
        throw new Error(`サーバーに接続できません。バックエンドサーバーが起動しているか確認してください。\n\n別のターミナルで「npm run dev:server」を実行してください。\n\n詳細: ${fetchError instanceof Error ? fetchError.message : String(fetchError)}`)
      } finally {
        clearTimeout(timeoutId)
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || `サーバーエラー: ${response.status}`)
      }

      const data = await response.json()
      const prompt = data.prompt || data.caption || ''
      
      console.log('画像解析成功:', { caption: data.caption, prompt, fullData: data })
      
      // プロンプトを保存
      if (prompt && prompt.trim() !== '') {
        setGeneratedPrompts(prev => ({ ...prev, [imageId]: prompt }))
        console.log('プロンプトを保存しました:', prompt)
      } else {
        console.warn('プロンプトが空です:', { data, prompt })
        // プロンプトが空の場合でも、エラーとして扱う
        throw new Error('プロンプトが生成されませんでした')
      }
    } catch (error) {
      console.error('画像解析に失敗しました:', error)
      let errorMessage = '不明なエラー'
      
      if (error instanceof Error) {
        if (error.name === 'AbortError') {
          errorMessage = '画像解析がタイムアウトしました（90秒）'
        } else {
          errorMessage = error.message
        }
      } else {
        errorMessage = String(error)
      }
      
      // エラーメッセージを表示（サーバー接続エラーの場合は詳細な案内を表示）
      let alertMessage = `画像解析に失敗しました: ${errorMessage}`
      
      if (errorMessage.includes('接続できません') || errorMessage.includes('fetch') || errorMessage.includes('Failed to fetch')) {
        alertMessage += '\n\n【解決方法】\n1. 別のターミナルを開いてください\n2. 以下のコマンドを実行してください:\n   cd /Users/kiyototakeuchi/WebImage\n   npm run dev:server\n3. 「プロキシサーバーがポート 3001 で起動しました」と表示されるまで待ってください\n4. 再度画像をアップロードしてください'
      }
      
      alert(alertMessage)
    } finally {
      setAnalyzingImages(prev => ({ ...prev, [imageId]: false }))
    }
  }

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files
    if (!files) return

    const newImages: ImageItem[] = []
    
    for (const file of Array.from(files)) {
      if (file.type.startsWith('image/')) {
        const id = `${Date.now()}-${Math.random()}`
        const url = URL.createObjectURL(file)
        const imageItem: ImageItem = {
          id,
          url,
          file,
        }
        newImages.push(imageItem)
        
        // IndexedDBに保存
        try {
          await saveImageToDB(imageItem, userId)
        } catch (error) {
          console.error('画像の保存に失敗しました:', error)
        }
      }
    }

    setImages((prev) => [...prev, ...newImages])
    
    // 各画像を自動で解析
    for (const imageItem of newImages) {
      analyzeImage(imageItem.id, imageItem.file)
    }
    
    // ファイル入力のリセット
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handleDelete = async (id: string) => {
    const imageToDelete = images.find((img) => img.id === id)
    if (imageToDelete) {
      URL.revokeObjectURL(imageToDelete.url)
      
      // IndexedDBから削除
      try {
        await deleteImageFromDB(id, userId)
      } catch (error) {
        console.error('画像の削除に失敗しました:', error)
      }
    }
    
    setImages((prev) => prev.filter((img) => img.id !== id))
  }

  const handleUploadClick = () => {
    fileInputRef.current?.click()
  }

  const handleReload = async () => {
    setLoading(true)
    // 既存の画像のURLを解放
    images.forEach((img) => {
      URL.revokeObjectURL(img.url)
    })
    
    try {
      const savedImages = await loadImagesFromDB(userId)
      setImages(savedImages)
    } catch (error) {
      console.error('画像の読み込みに失敗しました:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleLogout = () => {
    // 画像のURLを解放
    images.forEach((img) => {
      URL.revokeObjectURL(img.url)
    })
    if (musicGeneratorRef.current) {
      musicGeneratorRef.current.stop()
    }
    setCurrentUser(null)
    window.location.reload()
  }

  const handleGenerateMusic = async (imageId: string) => {
    const image = images.find((img) => img.id === imageId)
    if (!image || !musicGeneratorRef.current) return

    // プロンプトを取得
    const prompt = generatedPrompts[imageId]
    
    if (!prompt || prompt.trim() === '') {
      if (analyzingImages[imageId]) {
        alert('画像解析中です。プロンプトが生成されるまでお待ちください。')
      } else {
        alert('プロンプトが生成されていません。画像をアップロードして解析が完了するまでお待ちください。')
      }
      return
    }

    setGeneratingMusic(imageId)
    try {
      console.log('AI音楽生成を開始...')
      console.log('使用するプロンプト:', prompt)
      
      // プロンプトを保存
      setGeneratedPrompts(prev => ({ ...prev, [imageId]: prompt }))
      
      // 音楽生成時間は20秒固定
      const duration = 20
      
      // AI音楽生成（色情報は使用しないが、将来の拡張のために保持）
      const colorData = await analyzeImageColors(image.url)
      
      // 音楽再生開始
      setPlayingMusic(prev => ({ ...prev, [imageId]: true }))
      
      try {
        await musicGeneratorRef.current.generateMusic(colorData, prompt, duration)
        console.log('AI音楽生成が完了しました')
      } catch (error) {
        // エラー時も再生状態をリセット
        setPlayingMusic(prev => ({ ...prev, [imageId]: false }))
        throw error
      }
    } catch (error) {
      console.error('AI音楽生成に失敗しました:', error)
      const errorMessage = error instanceof Error ? error.message : String(error)
      console.error('エラー詳細:', error)
      
      // より詳細なエラーメッセージ
      let userMessage = `AI音楽生成に失敗しました: ${errorMessage}`
      
      if (errorMessage.includes('接続できません') || errorMessage.includes('fetch') || errorMessage.includes('Failed to fetch')) {
        userMessage += '\n\nバックエンドサーバーが起動していない可能性があります。\n別のターミナルで「npm run dev:server」を実行してください。'
      } else if (errorMessage.includes('Insufficient credit') || errorMessage.includes('credit')) {
        userMessage += '\n\nReplicateアカウントのクレジットが不足しています。\nhttps://replicate.com/account/billing でクレジットを購入してください。'
      }
      
      alert(userMessage)
    } finally {
      setGeneratingMusic(null)
    }
  }

  const handleStartEditPrompt = (imageId: string) => {
    setEditingPrompts(prev => ({ ...prev, [imageId]: generatedPrompts[imageId] || '' }))
    setIsEditingPrompt(prev => ({ ...prev, [imageId]: true }))
  }

  const handleCancelEditPrompt = (imageId: string) => {
    setIsEditingPrompt(prev => ({ ...prev, [imageId]: false }))
    setEditingPrompts(prev => {
      const newState = { ...prev }
      delete newState[imageId]
      return newState
    })
  }

  const handleSavePrompt = (imageId: string) => {
    const prompt = editingPrompts[imageId]?.trim()
    if (prompt) {
      setGeneratedPrompts(prev => ({ ...prev, [imageId]: prompt }))
    }
    setIsEditingPrompt(prev => ({ ...prev, [imageId]: false }))
    setEditingPrompts(prev => {
      const newState = { ...prev }
      delete newState[imageId]
      return newState
    })
  }

  const handlePromptChange = (imageId: string, value: string) => {
    setEditingPrompts(prev => ({ ...prev, [imageId]: value }))
  }

  const handleRegeneratePrompt = async (imageId: string) => {
    const image = images.find((img) => img.id === imageId)
    if (!image) return
    
    // 画像解析を再実行（regenerateフラグをtrueに設定）
    await analyzeImage(imageId, image.file, true)
  }

  const handleStopMusic = (imageId: string) => {
    if (musicGeneratorRef.current) {
      musicGeneratorRef.current.stop()
      setPlayingMusic(prev => ({ ...prev, [imageId]: false }))
    }
  }

  return (
    <div className="app">
      <header className="header">
        <h1>画像カタログ - {userId}</h1>
        <div className="button-group">
          <button className="reload-button" onClick={handleReload}>
            🔄 リロード
          </button>
          <button className="upload-button" onClick={handleUploadClick}>
            画像をアップロード
          </button>
          <button className="logout-button" onClick={handleLogout}>
            ログアウト
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleFileSelect}
          style={{ display: 'none' }}
        />
      </header>

      <div className="catalog">
        {loading ? (
          <div className="empty-state">
            <p>読み込み中...</p>
          </div>
        ) : images.length === 0 ? (
          <div className="empty-state">
            <p>画像がありません</p>
            <p>「画像をアップロード」ボタンから画像を追加してください</p>
          </div>
        ) : (
          <>
            {/* プロンプト一覧セクション */}
            {Object.keys(generatedPrompts).length > 0 && (
              <div className="prompts-section">
                <h2>生成されたプロンプト一覧</h2>
                <div className="prompts-list">
                  {images
                    .filter(img => generatedPrompts[img.id])
                    .map((image) => (
                      <div key={image.id} className="prompt-item">
                        <div className="prompt-image-preview">
                          <img src={image.url} alt={image.file.name} />
                        </div>
                        <div className="prompt-content">
                          <div className="prompt-filename">{image.file.name}</div>
                          <div className="prompt-text-large">{generatedPrompts[image.id]}</div>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}
            
            <div className="image-grid">
              {images.map((image) => (
                <div key={image.id} className="image-item">
                  <img src={image.url} alt={image.file.name} />
                  <button
                    className="delete-button"
                    onClick={() => handleDelete(image.id)}
                    aria-label="削除"
                  >
                    ×
                  </button>
                <div className="image-controls">
                  <button
                    className="prompt-regenerate-button"
                    onClick={() => handleRegeneratePrompt(image.id)}
                    disabled={analyzingImages[image.id] || !generatedPrompts[image.id] || generatingMusic === image.id || playingMusic[image.id]}
                    aria-label="プロンプトを再作成"
                  >
                    {analyzingImages[image.id] ? '⏳ 解析中...' : '🔄 プロンプト再作成'}
                  </button>
                  <button
                    className="music-button"
                    onClick={() => handleGenerateMusic(image.id)}
                    disabled={generatingMusic === image.id || analyzingImages[image.id] || !generatedPrompts[image.id] || playingMusic[image.id]}
                    aria-label="音楽を生成"
                  >
                    {generatingMusic === image.id ? '🎵 生成中...' : analyzingImages[image.id] ? '⏳ 解析中...' : !generatedPrompts[image.id] ? '⏳ プロンプト待ち' : '🎵 音楽生成'}
                  </button>
                  <button
                    className="music-stop-button"
                    onClick={() => handleStopMusic(image.id)}
                    disabled={!playingMusic[image.id] || generatingMusic === image.id}
                    aria-label="音楽を停止"
                  >
                    ⏹️ 音楽停止
                  </button>
                </div>
                {analyzingImages[image.id] && (
                  <div className="prompt-display">
                    <div className="prompt-label">画像解析中...</div>
                    <div className="prompt-text">AIが画像を解析してプロンプトを生成しています</div>
                  </div>
                )}
                {generatedPrompts[image.id] && !analyzingImages[image.id] && (
                  <div className="prompt-display">
                    {isEditingPrompt[image.id] ? (
                      <>
                        <div className="prompt-label">プロンプトを編集:</div>
                        <textarea
                          className="prompt-edit-textarea"
                          value={editingPrompts[image.id] || generatedPrompts[image.id] || ''}
                          onChange={(e) => handlePromptChange(image.id, e.target.value)}
                          rows={3}
                        />
                        <div className="prompt-edit-actions">
                          <button
                            className="prompt-save-button"
                            onClick={() => handleSavePrompt(image.id)}
                          >
                            保存
                          </button>
                          <button
                            className="prompt-cancel-button"
                            onClick={() => handleCancelEditPrompt(image.id)}
                          >
                            キャンセル
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="prompt-label">生成されたプロンプト:</div>
                        <div className="prompt-text">{generatedPrompts[image.id]}</div>
                        <button
                          className="prompt-edit-button"
                          onClick={() => handleStartEditPrompt(image.id)}
                          aria-label="プロンプトを編集"
                        >
                          ✏️ 編集
                        </button>
                      </>
                    )}
                  </div>
                )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// メインAppコンポーネント
function App() {
  const [currentUser, setCurrentUserState] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // 起動時に保存されたユーザー情報を確認
    const savedUser = getCurrentUser()
    if (savedUser) {
      setCurrentUserState(savedUser)
    }
    setLoading(false)
  }, [])

  const handleLogin = (username: string) => {
    setCurrentUser(username) // localStorageに保存
    setCurrentUserState(username)
  }

  if (loading) {
    return (
      <div className="app">
        <div className="empty-state">
          <p>読み込み中...</p>
        </div>
      </div>
    )
  }

  if (!currentUser) {
    return <Login onLogin={handleLogin} />
  }

  return <ImageCatalog userId={currentUser} />
}

export default App
