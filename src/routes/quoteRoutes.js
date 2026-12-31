const express = require('express');
const router = express.Router();

const FAVQS_BASE_URL = 'https://favqs.com/api';
const FAVQS_TOKEN = process.env.FAVQS_API_TOKEN || '65150caea3a17b62165ba6c86389d72b';

function formatFavQsQuote(q) {
  if (!q) return null;
  let text = q.body || '';
  if (!text && Array.isArray(q.lines) && q.lines.length > 0) {
    text = q.lines.map((l) => `${l.author || ''}: "${l.body || ''}"`).join(' | ');
  }
  if (!text) return null;
  return {
    id: q.id,
    text,
    author: q.author || 'Unknown',
    tags: q.tags || [],
  };
}

// GET /api/quotes/qotd (?random=1 for a random FavQs quote)
router.get('/qotd', async (req, res) => {
  try {
    const useRandom = req.query.random === '1' || req.query.random === 'true';

    if (useRandom) {
      const page = Math.floor(Math.random() * 20) + 1;
      const listRes = await fetch(`${FAVQS_BASE_URL}/quotes?page=${page}`, {
        headers: {
          Authorization: `Token token="${FAVQS_TOKEN}"`,
          'Content-Type': 'application/json',
        },
      });
      if (listRes.ok) {
        const listData = await listRes.json();
        const items = Array.isArray(listData?.quotes)
          ? listData.quotes.filter((q) => q && (q.body || (q.lines && q.lines.length > 0)))
          : [];
        if (items.length > 0) {
          const picked = items[Math.floor(Math.random() * items.length)];
          const formatted = formatFavQsQuote(picked);
          if (formatted) {
            return res.status(200).json({ success: true, quote: formatted });
          }
        }
      }
    }

    const response = await fetch(`${FAVQS_BASE_URL}/qotd`, {
      headers: {
        Authorization: `Token token="${FAVQS_TOKEN}"`,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        message: `FavQs API returned ${response.status}`,
      });
    }

    const data = await response.json();
    const formatted = formatFavQsQuote(data?.quote);
    if (!formatted) {
      return res.status(502).json({ success: false, message: 'Invalid quote payload' });
    }

    return res.status(200).json({ success: true, quote: formatted });
  } catch (err) {
    return res.status(502).json({
      success: false,
      message: err.message || 'Failed to fetch quote',
    });
  }
});

module.exports = router;
