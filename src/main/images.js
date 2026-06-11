'use strict'
const fs = require('fs')
const path = require('path')

const SUPPORTED = new Set(['.jpg', '.jpeg', '.png', '.webp'])

/**
 * Le as imagens suportadas (JPG, JPEG, PNG, WEBP) dentro de uma pasta.
 */
function readImages (folderPath) {
  let entries = []
  try {
    entries = fs.readdirSync(folderPath, { withFileTypes: true })
  } catch (_e) {
    return []
  }
  const result = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const ext = path.extname(entry.name).toLowerCase()
    if (!SUPPORTED.has(ext)) continue
    const filePath = path.join(folderPath, entry.name)
    let stat
    try { stat = fs.statSync(filePath) } catch (_e) { continue }
    result.push({
      filePath,
      fileName: entry.name,
      lastModified: stat.mtimeMs,
      sizeBytes: stat.size
    })
  }
  return result
}

function fileExists (filePath) {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile()
  } catch (_e) {
    return false
  }
}

function readBuffer (filePath) {
  return fs.readFileSync(filePath)
}

module.exports = { readImages, fileExists, readBuffer, SUPPORTED }
