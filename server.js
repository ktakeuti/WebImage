import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'

dotenv.config()

const app = express()
const PORT = 3001

app.use(cors())
app.use(express.json({ limit: '50mb' })) // リクエストボディのサイズ制限を50MBに増やす
app.use(express.urlencoded({ extended: true, limit: '50mb' })) // URLエンコードされたデータのサイズ制限も増やす

// 画像解析エンドポイント（Replicate BLIP-2を使用）
app.post('/api/analyze-image', async (req, res) => {
  try {
    const { imageBase64, regenerate } = req.body
    
    if (!imageBase64) {
      return res.status(400).json({ error: '画像データが必要です' })
    }

    const apiKey = process.env.VITE_REPLICATE_API_KEY || process.env.REPLICATE_API_KEY
    
    if (!apiKey) {
      return res.status(500).json({ error: 'Replicate APIキーが設定されていません' })
    }

    console.log('画像解析リクエストを受信')

    // Replicate BLIPで画像を解析（キャプション生成）
    // BLIPは画像から詳細なキャプションを生成するのに適している
    // 正しいバージョンIDを使用（salesforce/blipのバージョン）
    // 注意: バージョンIDが無効な場合は、https://replicate.com/salesforce/blip で最新のバージョンIDを確認してください
    const response = await fetch('https://api.replicate.com/v1/predictions', {
      method: 'POST',
      headers: {
        'Authorization': `Token ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        version: '2e1dddc8621f72155f24cf2e0adbde548458d3cab9f00c0139eea840d0ac4746', // salesforce/blip model version
        input: {
          image: `data:image/jpeg;base64,${imageBase64}`,
          task: 'image_captioning', // キャプション生成
        },
      }),
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      console.error('Replicate APIエラー:', errorData)
      
      // バージョンエラーの場合、より詳細な情報を提供
      if (response.status === 422 && errorData.detail && (errorData.detail.includes('version') || errorData.title === 'Invalid version or not permitted')) {
        return res.status(422).json({ 
          error: `モデルのバージョンIDが無効です。以下の手順で正しいバージョンIDを確認してください:`,
          details: errorData,
          steps: [
            '1. https://replicate.com/salesforce/blip にアクセス',
            '2. モデルページの「API」セクションを確認',
            '3. 最新のバージョンIDをコピー',
            '4. server.jsの40行目付近のversionフィールドを更新',
            '5. サーバーを再起動'
          ],
          currentVersion: '2e1dddc8621f72155f24cf2e0adbde548458d3cab9f00c0139eea840d0ac4746'
        })
      }
      
      return res.status(response.status).json({ error: `Replicate APIエラー: ${JSON.stringify(errorData)}` })
    }

    const prediction = await response.json()
    console.log('画像解析予測作成:', prediction.id)

    // 予測の完了を待機（最大60秒）
    let result = prediction
    let waitCount = 0
    const maxWaitCount = 30 // 30回 × 2秒 = 60秒
    
    while (result.status === 'starting' || result.status === 'processing') {
      if (waitCount >= maxWaitCount) {
        return res.status(500).json({ error: '画像解析がタイムアウトしました（60秒）' })
      }
      
      await new Promise(resolve => setTimeout(resolve, 2000))
      waitCount++
      
      const statusResponse = await fetch(`https://api.replicate.com/v1/predictions/${result.id}`, {
        headers: {
          'Authorization': `Token ${apiKey}`,
        },
      })
      
      if (!statusResponse.ok) {
        const errorData = await statusResponse.json().catch(() => ({}))
        console.error('予測ステータスの取得に失敗:', errorData)
        return res.status(500).json({ error: '予測ステータスの取得に失敗しました', details: JSON.stringify(errorData) })
      }
      
      result = await statusResponse.json()
      console.log(`画像解析ステータス (${waitCount}/${maxWaitCount}):`, result.status)
      
      if (result.error) {
        console.error('予測エラー:', result.error)
        return res.status(500).json({ error: `画像解析エラー: ${result.error}` })
      }
    }

    if (result.status === 'failed' || result.status === 'canceled') {
      return res.status(500).json({ error: `画像解析に失敗しました: ${result.error || '不明なエラー'}` })
    }

    if (!result.output || (typeof result.output === 'string' && result.output.trim() === '')) {
      console.error('画像解析の結果が空です:', result)
      return res.status(500).json({ error: '画像解析の結果が空です', details: JSON.stringify(result) })
    }

    // BLIP-2の出力は文字列または配列の可能性がある
    let caption = ''
    if (typeof result.output === 'string') {
      caption = result.output
    } else if (Array.isArray(result.output)) {
      caption = result.output[0] || result.output.join(' ')
    } else if (result.output && typeof result.output === 'object') {
      // オブジェクトの場合は、captionプロパティを探す
      caption = result.output.caption || result.output.text || JSON.stringify(result.output)
    } else {
      caption = String(result.output || '')
    }
    
    console.log('画像解析成功 - 生のキャプション:', caption)
    console.log('画像解析成功 - 結果の型:', typeof result.output, Array.isArray(result.output))

    // BLIP-2のキャプションから音楽生成用プロンプトを生成
    const musicPrompt = enhancePromptForMusic(caption, regenerate)
    console.log('音楽生成用プロンプト:', musicPrompt)
    
    res.json({ caption: caption, prompt: musicPrompt })
  } catch (error) {
    console.error('エラー:', error)
    res.status(500).json({ error: error.message || 'サーバーエラーが発生しました' })
  }
})

// プロンプトを音楽生成用に強化
function enhancePromptForMusic(prompt, regenerate = false) {
  // CLIP Interrogatorの出力を基に、音楽生成に適したプロンプトに変換
  let enhancedPrompt = prompt
  
  // 音楽生成用のキーワードを追加（既に含まれていない場合）
  const musicKeywords = []
  
  // 再生成時はランダムな要素を追加してバリエーションを作る
  if (regenerate) {
    const randomStyles = [
      ['cinematic', 'epic', 'orchestral'],
      ['ambient', 'atmospheric', 'ethereal'],
      ['melodic', 'harmonic', 'symphonic'],
      ['rhythmic', 'pulsating', 'dynamic'],
      ['peaceful', 'serene', 'meditative'],
      ['energetic', 'upbeat', 'lively'],
      ['mysterious', 'dark', 'ominous'],
      ['bright', 'cheerful', 'uplifting']
    ]
    const randomStyle = randomStyles[Math.floor(Math.random() * randomStyles.length)]
    musicKeywords.push(...randomStyle)
  }
  
  // 季節のキーワードから雰囲気を追加
  if (enhancedPrompt.toLowerCase().includes('autumn') || enhancedPrompt.toLowerCase().includes('fall')) {
    musicKeywords.push('nostalgic', 'peaceful', 'melancholic')
  } else if (enhancedPrompt.toLowerCase().includes('spring')) {
    musicKeywords.push('fresh', 'cheerful', 'uplifting')
  } else if (enhancedPrompt.toLowerCase().includes('summer')) {
    musicKeywords.push('bright', 'energetic', 'vibrant')
  } else if (enhancedPrompt.toLowerCase().includes('winter')) {
    musicKeywords.push('calm', 'serene', 'quiet')
  }
  
  // 色のキーワードから雰囲気を追加
  if (enhancedPrompt.toLowerCase().includes('yellow') || enhancedPrompt.toLowerCase().includes('golden')) {
    musicKeywords.push('warm', 'gentle')
  } else if (enhancedPrompt.toLowerCase().includes('red') || enhancedPrompt.toLowerCase().includes('orange')) {
    musicKeywords.push('vibrant', 'energetic')
  } else if (enhancedPrompt.toLowerCase().includes('blue') || enhancedPrompt.toLowerCase().includes('sky')) {
    musicKeywords.push('calm', 'peaceful')
  } else if (enhancedPrompt.toLowerCase().includes('green')) {
    musicKeywords.push('natural', 'refreshing')
  }
  
  // オブジェクトから雰囲気を追加
  if (enhancedPrompt.toLowerCase().includes('tree') || enhancedPrompt.toLowerCase().includes('forest')) {
    musicKeywords.push('ambient', 'nature sounds')
  } else if (enhancedPrompt.toLowerCase().includes('ocean') || enhancedPrompt.toLowerCase().includes('sea') || enhancedPrompt.toLowerCase().includes('water')) {
    musicKeywords.push('flowing', 'ambient', 'water sounds')
  } else if (enhancedPrompt.toLowerCase().includes('city') || enhancedPrompt.toLowerCase().includes('urban') || enhancedPrompt.toLowerCase().includes('street')) {
    musicKeywords.push('dynamic', 'urban atmosphere')
  }
  
  // 再生成時は追加のランダムな音楽スタイルを追加
  if (regenerate) {
    const additionalStyles = [
      'with subtle percussion',
      'with gentle strings',
      'with soft piano',
      'with electronic elements',
      'with acoustic instruments',
      'with synthesizer',
      'with orchestral arrangement',
      'with minimal instrumentation'
    ]
    const randomAdditional = additionalStyles[Math.floor(Math.random() * additionalStyles.length)]
    musicKeywords.push(randomAdditional)
  }
  
  // キーワードを追加（重複を避ける）
  if (musicKeywords.length > 0) {
    const uniqueKeywords = [...new Set(musicKeywords)]
    enhancedPrompt += ', ' + uniqueKeywords.join(', ')
  }
  
  return enhancedPrompt
}

// Replicate APIへのプロキシエンドポイント
app.post('/api/generate-music', async (req, res) => {
  try {
    const { prompt, duration } = req.body
    
    if (!prompt) {
      return res.status(400).json({ error: 'プロンプトが必要です' })
    }

    const apiKey = process.env.VITE_REPLICATE_API_KEY || process.env.REPLICATE_API_KEY
    
    if (!apiKey) {
      return res.status(500).json({ error: 'Replicate APIキーが設定されていません' })
    }

    // 音楽生成時間は20秒固定
    const musicDuration = 20

    console.log('音楽生成リクエスト:', { prompt, duration: musicDuration })

    // Replicate APIで予測を作成
    const response = await fetch('https://api.replicate.com/v1/predictions', {
      method: 'POST',
      headers: {
        'Authorization': `Token ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        version: 'b05b1dff1d8c6dc63d14b0cdb42135378dcb87f6373b0d3d341ede46e59e2b38',
        input: {
          prompt: prompt,
          duration: musicDuration,
          model_version: 'large',
        },
      }),
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      return res.status(response.status).json({ error: `Replicate APIエラー: ${JSON.stringify(errorData)}` })
    }

    const prediction = await response.json()
    console.log('予測作成:', prediction.id)

    // 予測の完了を待機
    let result = prediction
    while (result.status === 'starting' || result.status === 'processing') {
      await new Promise(resolve => setTimeout(resolve, 2000))
      
      const statusResponse = await fetch(`https://api.replicate.com/v1/predictions/${result.id}`, {
        headers: {
          'Authorization': `Token ${apiKey}`,
        },
      })
      
      if (!statusResponse.ok) {
        return res.status(500).json({ error: '予測ステータスの取得に失敗しました' })
      }
      
      result = await statusResponse.json()
      console.log('予測ステータス:', result.status)
    }

    if (result.status === 'failed' || result.status === 'canceled') {
      return res.status(500).json({ error: `音楽生成に失敗しました: ${result.error || '不明なエラー'}` })
    }

    if (!result.output || result.output.length === 0) {
      return res.status(500).json({ error: '音楽生成の結果が空です' })
    }

    const audioUrl = Array.isArray(result.output) ? result.output[0] : result.output
    console.log('音楽生成成功:', audioUrl)

    res.json({ audioUrl })
  } catch (error) {
    console.error('エラー:', error)
    res.status(500).json({ error: error.message || 'サーバーエラーが発生しました' })
  }
})

app.listen(PORT, () => {
  console.log(`プロキシサーバーがポート ${PORT} で起動しました`)
})

