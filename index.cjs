const express = require('express');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const app = express();
const PORT = 3000;

// Load URLs into memory (efficient for smaller datasets)
let urls = [];
const urlsFile = 'urls.txt';

function loadUrls() {
  if (fs.existsSync(urlsFile)) {
    const content = fs.readFileSync(urlsFile, 'utf8');
    urls = content.split('\n').filter(Boolean);
    console.log(`Loaded ${urls.length} URLs into memory`);
  } else {
    console.log('⚠️  urls.txt not found. Run crawler.js first.');
  }
}

loadUrls();

// Serve the HTML file
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'search.html'));
});

// Fast in-memory search for smaller datasets
app.get('/search', (req, res) => {
  const query = req.query.q?.toLowerCase().trim();
  
  if (!query) {
    return res.json({ results: [], total: 0 });
  }

  try {
    const startTime = Date.now();
    const searchTerm = query.replace(/_/g, ' ');
    
    const results = urls.filter(url => {
      const pageName = url.split('/wiki/')[1] || '';
      const decodedName = decodeURIComponent(pageName).toLowerCase().replace(/_/g, ' ');
      return decodedName.includes(searchTerm);
    }).slice(0, 100);
    
    const duration = Date.now() - startTime;
    console.log(`Search for "${query}" found ${results.length} results in ${duration}ms`);
    
    res.json({ 
      results: results,
      total: results.length,
      searchTime: duration
    });
  } catch (error) {
    console.error('Search error:', error);
    res.status(500).json({ error: 'Search failed' });
  }
});

// Stats endpoint
app.get('/stats', (req, res) => {
  res.json({ count: urls.length });
});

// Reload URLs endpoint
app.get('/reload', (req, res) => {
  loadUrls();
  res.json({ message: 'URLs reloaded', count: urls.length });
});

app.listen(PORT, () => {
  console.log(`\n🔍 Wikipedia Search Engine running`);
  console.log(`📍 http://localhost:${PORT}`);
  console.log(`📊 Stats: http://localhost:${PORT}/stats\n`);
});
