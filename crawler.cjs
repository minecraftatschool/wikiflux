const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

const urlsFile = 'urls.txt';
const queueFile = 'queue.txt';
const startUrl = 'https://en.m.wikipedia.org/wiki/A';
const visitedUrls = new Set();
const maxUrls = 20000;
const checkpointInterval = 1000;
const batchSize = 100;
const numPages = 5;

let urlQueue = [];
let pendingWrites = [];
let urlCount = 0;
let isProcessing = false;

// Load existing URLs if file exists
if (fs.existsSync(urlsFile)) {
  const existing = fs.readFileSync(urlsFile, 'utf8').split('\n').filter(Boolean);
  existing.forEach(url => visitedUrls.add(url));
  urlCount = visitedUrls.size;
  console.log(`Loaded ${urlCount} existing URLs`);
}

// Load queue if exists
if (fs.existsSync(queueFile)) {
  const queueData = fs.readFileSync(queueFile, 'utf8').split('\n').filter(Boolean);
  urlQueue = queueData.filter(url => !visitedUrls.has(url));
  console.log(`Loaded ${urlQueue.length} queued URLs`);
}

// Initialize queue if empty
if (urlQueue.length === 0) {
  urlQueue.push(startUrl);
  console.log('Starting fresh from:', startUrl);
}

// Thread-safe queue operations
function getNextUrl() {
  while (urlQueue.length > 0) {
    const url = urlQueue.shift();
    if (!visitedUrls.has(url)) {
      return url;
    }
  }
  return null;
}

function addUrls(urls) {
  for (const url of urls) {
    if (!visitedUrls.has(url)) {
      urlQueue.push(url);
    }
  }
}

// Batch write to file
function flushWrites() {
  if (pendingWrites.length > 0) {
    fs.appendFileSync(urlsFile, pendingWrites.join('\n') + '\n');
    pendingWrites = [];
  }
}

// Save queue periodically
function saveQueue() {
  const queueToSave = urlQueue.slice(0, 10000);
  fs.writeFileSync(queueFile, queueToSave.join('\n'));
}

// Save progress and exit gracefully
function saveAndExit() {
  console.log('\nSaving progress...');
  flushWrites();
  saveQueue();
  console.log(`Saved ${urlCount} URLs. Queue size: ${urlQueue.length}`);
  process.exit(0);
}

process.on('SIGINT', saveAndExit);
process.on('SIGTERM', saveAndExit);

let lastCheckpoint = Date.now();
let lastLog = Date.now();

// Crawl function for a single page
async function crawlWithPage(page, pageId) {
  // Optimize page performance
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const resourceType = req.resourceType();
    if (['image', 'stylesheet', 'font', 'media'].includes(resourceType)) {
      req.abort();
    } else {
      req.continue();
    }
  });

  let pageUrlCount = 0;

  while (urlCount < maxUrls) {
    const currentUrl = getNextUrl();

    if (!currentUrl) {
      // Wait a bit for other pages to add more URLs
      await new Promise(resolve => setTimeout(resolve, 1000));
      continue;
    }

    try {
      // Log less frequently to avoid spam
      if (Date.now() - lastLog > 500) {
        const progress = ((urlCount / maxUrls) * 100).toFixed(1);
        console.log(`[Page ${pageId}] ${urlCount}/${maxUrls} (${progress}%) | Queue: ${urlQueue.length}`);
        lastLog = Date.now();
      }
      
      await page.goto(currentUrl, { 
        waitUntil: 'domcontentloaded',
        timeout: 15000 
      });

      visitedUrls.add(currentUrl);
      pendingWrites.push(currentUrl);
      urlCount++;
      pageUrlCount++;

      // Extract Wikipedia links
      const links = await page.evaluate(() => {
        const anchors = Array.from(document.querySelectorAll('a[href^="/wiki/"]'));
        return anchors
          .map(a => a.getAttribute('href'))
          .filter(href => 
            href &&
            !href.includes(':') &&
            !href.includes('#')
          )
          .map(href => `https://en.m.wikipedia.org${href}`);
      });

      // Add new links to queue
      addUrls(links);

      // Batch write
      if (pendingWrites.length >= batchSize) {
        flushWrites();
      }

      // Checkpoint
      if (urlCount % checkpointInterval === 0) {
        flushWrites();
        saveQueue();
        const elapsed = ((Date.now() - lastCheckpoint) / 1000).toFixed(1);
        const rate = (checkpointInterval / elapsed).toFixed(1);
        console.log(`✓ Checkpoint: ${urlCount} URLs saved (${rate} URLs/sec) | Queue: ${urlQueue.length}`);
        lastCheckpoint = Date.now();
      }

    } catch (error) {
      if (!error.message.includes('timeout')) {
        console.error(`[Page ${pageId}] Error: ${error.message}`);
      }
      // Don't re-add timeout URLs to avoid infinite loops
    }

    // Small delay between requests
    await new Promise(resolve => setTimeout(resolve, 50));
  }

  console.log(`[Page ${pageId}] Finished! Crawled ${pageUrlCount} URLs`);
}

async function crawl() {
  console.log('Launching browser...');
  
  const browser = await puppeteer.launch({
    headless: false,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage'
    ]
  });

  console.log('Creating pages...');
  
  // Create multiple pages
  const pages = [];
  for (let i = 0; i < numPages; i++) {
    const page = await browser.newPage();
    pages.push(page);
    console.log(`Page ${i + 1} created`);
  }

  console.log(`\n🚀 Starting ${numPages} parallel crawlers...\n`);

  // Start crawling with all pages in parallel
  const crawlPromises = pages.map((page, index) => 
    crawlWithPage(page, index + 1)
  );

  await Promise.all(crawlPromises);

  flushWrites();
  saveQueue();
  await browser.close();
  console.log(`\n🎉 Crawling complete! Total URLs: ${urlCount}`);
}

console.log('=== WikiFlux Crawler ===');
console.log(`Target: ${maxUrls.toLocaleString()} URLs`);
console.log(`Parallel pages: ${numPages}`);
console.log('Press Ctrl+C to save and exit\n');

crawl().catch(error => {
  console.error('Fatal error:', error);
  saveAndExit();
});
