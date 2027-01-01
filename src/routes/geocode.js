const express = require('express');
const { protect } = require('../middleware/auth');

const router = express.Router();

const OLA_KEY = process.env.OLA_MAPS_API_KEY;

router.use(protect);

router.get('/reverse', async (req, res) => {
  try {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ success: false, message: 'Valid lat and lng are required' });
    }

    if (OLA_KEY) {
      const olaRes = await fetch(
        `https://api.olamaps.io/places/v1/reverse-geocode?latlng=${lat},${lng}&api_key=${encodeURIComponent(OLA_KEY)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (olaRes.ok) {
        const data = await olaRes.json();
        const first = data?.results?.[0];
        if (first?.formatted_address) {
          return res.json({
            success: true,
            address: first.formatted_address,
            source: 'olamaps',
          });
        }
      }
    }

    const nomRes = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
      { headers: { 'User-Agent': 'StaffSync-HRMS-Backend/1.0' } }
    );
    if (nomRes.ok) {
      const data = await nomRes.json();
      if (data?.display_name) {
        return res.json({
          success: true,
          address: data.display_name,
          source: 'nominatim',
        });
      }
    }

    return res.json({
      success: true,
      address: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      source: 'coordinates',
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Reverse geocoding failed' });
  }
});

router.post('/route', async (req, res) => {
  try {
    const { origin, destination, waypoints } = req.query;

    if (!origin || !destination) {
      return res.status(400).json({
        success: false,
        message: 'origin and destination are required',
      });
    }

    if (!OLA_KEY) {
      return res.status(500).json({
        success: false,
        message: 'OLA_MAPS_API_KEY is not configured',
      });
    }

    const params = new URLSearchParams({
      origin,
      destination,
      overview: 'full',
      api_key: OLA_KEY,
    });

    if (waypoints) {
      params.append('waypoints', waypoints);
    }

    const olaRes = await fetch(
      `https://api.olamaps.io/routing/v1/directions?${params}`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'X-Request-Id': Date.now().toString(),
        },
      }
    );

    const data = await olaRes.json();

    return res.status(olaRes.status).json(data);
  } catch (err) {
    console.error('OLA route error:', err);

    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

module.exports = router;