const Holiday = require('../models/Holiday');
const mongoose = require('mongoose');
const path = require('path');
const moment = require('moment');
const csv = require('csv-parser');
const fs = require('fs');
const createCsvWriter = require('csv-writer').createObjectCsvWriter;
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');
const {
  uploadHolidayImage,
  deleteFromCloudinary
} = require('../middleware/upload');

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeHolidayName(name) {
  return String(name || '')
    .trim()
    .replace(/\b(19|20)\d{2}\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function copyHolidayImage(image) {
  if (!image?.url) return null;
  return {
    url: image.url,
    publicId: image.publicId || null,
    format: image.format || null,
    bytes: image.bytes ?? null,
    width: image.width ?? null,
    height: image.height ?? null,
    originalFilename: image.originalFilename || null,
    uploadedAt: image.uploadedAt || new Date()
  };
}

/**
 * Find the most recent holiday with the same name in the tenant that already has an image.
 * Returns a clean image object to copy onto a newly created holiday, or null if none exists.
 */
async function findReusableHolidayImage(name, tenantFilter, session = null) {
  const trimmedName = String(name || '').trim();
  if (!trimmedName) return null;

  let query = Holiday.findOne({
    ...tenantFilter,
    name: new RegExp(`^${escapeRegex(trimmedName)}$`, 'i'),
    'image.url': { $exists: true, $nin: [null, ''] }
  })
    .sort({ date: -1, createdAt: -1 })
    .select('image')
    .lean();

  if (session) {
    query = query.session(session);
  }

  const match = await query;
  if (match?.image?.url) {
    return copyHolidayImage(match.image);
  }

  const normalized = normalizeHolidayName(trimmedName);
  if (!normalized) return null;

  let fallbackQuery = Holiday.find({
    ...tenantFilter,
    'image.url': { $exists: true, $nin: [null, ''] }
  })
    .sort({ date: -1, createdAt: -1 })
    .select('name image')
    .lean();

  if (session) {
    fallbackQuery = fallbackQuery.session(session);
  }

  const candidates = await fallbackQuery;
  const fallbackMatch = candidates.find(
    (c) => normalizeHolidayName(c.name) === normalized
  );
  return fallbackMatch ? copyHolidayImage(fallbackMatch.image) : null;
}

/**
 * Populate missing holiday images from matching holidays in the same tenant at read time.
 * Mutates Mongoose documents in-place so virtuals (hasImage, imageThumbnail) reflect the image.
 */
async function attachReusableHolidayImages(holidays, tenantFilter) {
  const list = Array.isArray(holidays) ? holidays : (holidays ? [holidays] : []);
  const missing = list.filter((h) => h && (!h.image || !h.image.url));
  if (missing.length === 0) return holidays;

  const candidates = await Holiday.find({
    ...tenantFilter,
    'image.url': { $exists: true, $nin: [null, ''] }
  })
    .sort({ date: -1, createdAt: -1 })
    .select('name image')
    .lean();

  if (candidates.length === 0) return holidays;

  const exactMap = new Map();
  const normalizedMap = new Map();

  for (const c of candidates) {
    const exactKey = String(c.name || '').trim().toLowerCase();
    const normKey = normalizeHolidayName(c.name);
    if (exactKey && !exactMap.has(exactKey)) {
      exactMap.set(exactKey, c.image);
    }
    if (normKey && !normalizedMap.has(normKey)) {
      normalizedMap.set(normKey, c.image);
    }
  }

  for (const h of missing) {
    const exactKey = String(h.name || '').trim().toLowerCase();
    const normKey = normalizeHolidayName(h.name);
    const matched = exactMap.get(exactKey) || normalizedMap.get(normKey);
    if (matched) {
      const copied = copyHolidayImage(matched);
      if (typeof h.set === 'function') {
        h.set('image', copied);
      } else {
        h.image = copied;
      }
    }
  }

  return holidays;
}

/**
 * Delete a Cloudinary asset only when no other holiday document still references the same publicId.
 */
async function deleteCloudinaryImageIfUnused(publicId, excludeHolidayId) {
  if (!publicId) return false;
  const inUseElsewhere = await Holiday.exists({
    _id: { $ne: excludeHolidayId },
    'image.publicId': publicId
  });
  if (inUseElsewhere) {
    console.log('ℹ️ Keeping Cloudinary image (still referenced by another holiday):', publicId);
    return false;
  }
  await deleteFromCloudinary(publicId);
  return true;
}

// Add one or multiple holidays
exports.addHoliday = async (req, res) => {
  try {
    let holidays = req.body;
    if (!Array.isArray(holidays)) holidays = [holidays];
    const orgId = getTenantId(req);
    const tenantFilter = getTenantFilter(req);

    const createdHolidays = [];
    const errors = [];

    const session = await Holiday.startSession();
    session.startTransaction();

    try {
      for (const h of holidays) {
        const {
          name, date, description,
          type = 'Festival',
          category = 'Mandatory',
          maxAllowed = null,
          applicableTo = ['all'],
          image = null
        } = h;

        // Validate required fields
        if (!name || !date) {
          errors.push(`Holiday "${name || 'unknown'}": Name and date are required`);
          continue;
        }

        // Validate category
        if (!['Mandatory', 'Restricted'].includes(category)) {
          errors.push(`Holiday "${name}": Category must be 'Mandatory' or 'Restricted'`);
          continue;
        }

        // Validate maxAllowed for restricted holidays
        if (category === 'Restricted' && maxAllowed !== null) {
          if (!Number.isInteger(maxAllowed) || maxAllowed < 1) {
            errors.push(`Holiday "${name}": maxAllowed must be a positive integer`);
            continue;
          }
        }

        const parsedDate = new Date(date);
        if (isNaN(parsedDate.getTime())) {
          errors.push(`Holiday "${name}": Invalid date format`);
          continue;
        }

        // Check if holiday already exists on this date
        const existing = await Holiday.findOne({
          date: parsedDate,
          ...tenantFilter
        }).session(session);

        if (existing) {
          errors.push(`Holiday "${name}" already exists on ${parsedDate.toDateString()}`);
          continue;
        }

        let resolvedImage = image;
        if (!resolvedImage || !resolvedImage.url) {
          resolvedImage = await findReusableHolidayImage(name, tenantFilter, session);
        }

        const holiday = await Holiday.create([{
          organization: orgId || null,
          name,
          date: parsedDate,
          description,
          type,
          category,
          maxAllowed: category === 'Restricted' ? maxAllowed : null,
          applicableTo,
          image: resolvedImage, // ✅ Reuses matching holiday image if none provided
          createdBy: req.user?._id
        }], { session });

        createdHolidays.push(holiday[0]);
      }

      await session.commitTransaction();

      if (errors.length > 0) {
        return res.status(207).json({
          message: 'Some holidays were created with errors',
          created: createdHolidays,
          errors
        });
      }

      res.status(201).json({
        message: 'Holidays created successfully',
        data: createdHolidays
      });

    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
  } catch (error) {
    console.error('Add holiday error:', error);
    res.status(500).json({ message: 'Failed to create holidays', error: error.message });
  }
};

// ✅ NEW: Get today's holiday
exports.getTodayHoliday = async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    const tenantFilter = getTenantFilter(req);

    const holiday = await Holiday.findOne({
      date: { $gte: today, $lt: tomorrow },
      isActive: true,
      ...tenantFilter
    }).select('-__v');

    if (!holiday) {
      return res.json({
        success: true,
        isHoliday: false,
        date: today.toISOString().split('T')[0],
        data: null
      });
    }

    await attachReusableHolidayImages(holiday, tenantFilter);

    res.json({
      success: true,
      isHoliday: true,
      date: today.toISOString().split('T')[0],
      data: holiday
    });
  } catch (error) {
    console.error('Get today holiday error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch today\'s holiday',
      error: error.message
    });
  }
};

// ✅ NEW: Upload holiday image
exports.uploadHolidayImage = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);

    if (!req.file) {
      return res.status(400).json({ message: 'No image file uploaded' });
    }

    const holiday = await Holiday.findOne({ _id: id, ...tenantFilter });
    if (!holiday) {
      return res.status(404).json({ message: 'Holiday not found' });
    }

    // Delete old image if exists and not shared with another holiday
    if (holiday.image && holiday.image.publicId) {
      try {
        const deleted = await deleteCloudinaryImageIfUnused(holiday.image.publicId, holiday._id);
        if (deleted) {
          console.log('🗑️ Old holiday image deleted:', holiday.image.publicId);
        }
      } catch (err) {
        console.error('Failed to delete old image:', err.message);
        // Continue even if delete fails
      }
    }

    // Upload new image
    const uploadResult = await uploadHolidayImage(req.file.buffer, {
      folder: `holiday_images/${id}`
    });

    // Update holiday with image data
    holiday.image = {
      url: uploadResult.url,
      publicId: uploadResult.publicId,
      format: uploadResult.format,
      bytes: uploadResult.bytes,
      width: uploadResult.width,
      height: uploadResult.height,
      originalFilename: uploadResult.originalFilename,
      uploadedAt: new Date()
    };

    await holiday.save();

    res.json({
      success: true,
      message: 'Holiday image uploaded successfully',
      data: {
        holiday: holiday,
        image: holiday.image
      }
    });

  } catch (error) {
    console.error('Upload holiday image error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to upload holiday image',
      error: error.message
    });
  }
};

// ✅ NEW: Delete holiday image
exports.deleteHolidayImage = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);

    const holiday = await Holiday.findOne({ _id: id, ...tenantFilter });
    if (!holiday) {
      return res.status(404).json({ message: 'Holiday not found' });
    }

    if (!holiday.image || (!holiday.image.publicId && !holiday.image.url)) {
      return res.status(400).json({ message: 'Holiday has no image to delete' });
    }

    // Delete from Cloudinary only if no other holiday shares this image
    if (holiday.image.publicId) {
      await deleteCloudinaryImageIfUnused(holiday.image.publicId, holiday._id);
    }

    // Remove image data from holiday
    holiday.image = {
      url: null,
      publicId: null,
      format: null,
      bytes: null,
      width: null,
      height: null,
      originalFilename: null,
      uploadedAt: null
    };

    await holiday.save();

    res.json({
      success: true,
      message: 'Holiday image deleted successfully',
      data: holiday
    });

  } catch (error) {
    console.error('Delete holiday image error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete holiday image',
      error: error.message
    });
  }
};

// Update holiday
exports.updateHoliday = async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = req.body;
    const tenantFilter = getTenantFilter(req);

    // ✅ Validate category if provided
    if (updateData.category &&
      !['Mandatory', 'Restricted'].includes(updateData.category)) {
      return res.status(400).json({
        message: "Category must be 'Mandatory' or 'Restricted'"
      });
    }

    // ✅ If changing to Mandatory, clear maxAllowed
    if (updateData.category === 'Mandatory') {
      updateData.maxAllowed = null;
    }

    // ✅ Validate maxAllowed for restricted
    if (updateData.category === 'Restricted' && updateData.maxAllowed !== null) {
      if (!Number.isInteger(updateData.maxAllowed) || updateData.maxAllowed < 1) {
        return res.status(400).json({
          message: 'maxAllowed must be a positive integer for Restricted holidays'
        });
      }
    }

    if (updateData.date) {
      const parsedDate = new Date(updateData.date);
      if (isNaN(parsedDate.getTime())) {
        return res.status(400).json({ message: 'Invalid date format' });
      }
      updateData.date = parsedDate;

      const existing = await Holiday.findOne({
        date: updateData.date,
        _id: { $ne: id },
        ...tenantFilter
      });

      if (existing) {
        return res.status(400).json({
          message: `Holiday already exists on ${updateData.date.toDateString()}`
        });
      }
    }

    const holiday = await Holiday.findOneAndUpdate(
      { _id: id, ...tenantFilter },
      { ...updateData, updatedAt: new Date() },
      { new: true, runValidators: true }
    );

    if (!holiday) {
      return res.status(404).json({ message: 'Holiday not found' });
    }

    res.json({
      message: 'Holiday updated successfully',
      data: holiday
    });
  } catch (error) {
    console.error('Update holiday error:', error);
    res.status(500).json({ message: 'Failed to update holiday', error: error.message });
  }
};

// ✅ NEW: Update holiday image (replace)
exports.updateHolidayImage = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);

    if (!req.file) {
      return res.status(400).json({ message: 'No image file uploaded' });
    }

    const holiday = await Holiday.findOne({ _id: id, ...tenantFilter });
    if (!holiday) {
      return res.status(404).json({ message: 'Holiday not found' });
    }

    // Delete old image if exists and not shared with another holiday
    if (holiday.image && holiday.image.publicId) {
      try {
        await deleteCloudinaryImageIfUnused(holiday.image.publicId, holiday._id);
      } catch (err) {
        console.error('Failed to delete old image:', err.message);
      }
    }

    // Upload new image
    const uploadResult = await uploadHolidayImage(req.file.buffer, {
      folder: `holiday_images/${id}`
    });

    holiday.image = {
      url: uploadResult.url,
      publicId: uploadResult.publicId,
      format: uploadResult.format,
      bytes: uploadResult.bytes,
      width: uploadResult.width,
      height: uploadResult.height,
      originalFilename: uploadResult.originalFilename,
      uploadedAt: new Date()
    };

    await holiday.save();

    res.json({
      success: true,
      message: 'Holiday image updated successfully',
      data: {
        holiday: holiday,
        image: holiday.image
      }
    });

  } catch (error) {
    console.error('Update holiday image error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update holiday image',
      error: error.message
    });
  }
};

// Get all holidays with filtering and pagination
exports.getHolidays = async (req, res) => {
  try {
    const { year, month, type, category, isActive, search } = req.query; // ✅ added category
    const filter = {};

    if (isActive !== undefined) {
      filter.isActive = isActive === 'true' || isActive === '1';
    }

    if (year) {
      const startYear = new Date(parseInt(year), 0, 1);
      const endYear = new Date(parseInt(year) + 1, 0, 1);
      filter.date = { $gte: startYear, $lt: endYear };
    }

    if (month && year) {
      const startMonth = new Date(parseInt(year), parseInt(month) - 1, 1);
      const endMonth = new Date(parseInt(year), parseInt(month), 1);
      filter.date = { ...filter.date, $gte: startMonth, $lt: endMonth };
    }

    if (type) filter.type = type;

    // ✅ NEW: Category filter
    if (category) {
      filter.category = category;
    }

    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } }
      ];
    }

    const tenantFilter = getTenantFilter(req);
    Object.assign(filter, tenantFilter);

    console.log('Holiday filter:', filter);

    const holidays = await Holiday.find(filter)
      .sort({ date: 1 })
      .select('-__v');

    await attachReusableHolidayImages(holidays, tenantFilter);

    res.json({
      success: true,
      count: holidays.length,
      data: holidays,
      filters: { year, month, type, category, search, isActive }
    });
  } catch (error) {
    console.error('Get holidays error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch holidays',
      error: error.message
    });
  }
};

// Get holidays for a specific year
exports.getHolidaysByYear = async (req, res) => {
  try {
    const { year } = req.params;
    const { type, month } = req.query;

    if (!year || isNaN(parseInt(year))) {
      return res.status(400).json({ message: 'Valid year is required' });
    }

    const startDate = new Date(parseInt(year), 0, 1);
    const endDate = new Date(parseInt(year) + 1, 0, 1);

    const tenantFilter = getTenantFilter(req);
    let filter = {
      date: { $gte: startDate, $lt: endDate },
      isActive: true,
      ...tenantFilter,
    };

    if (type) filter.type = type;
    if (month) {
      filter.date = {
        ...filter.date,
        $gte: new Date(parseInt(year), parseInt(month) - 1, 1),
        $lte: new Date(parseInt(year), parseInt(month), 0, 23, 59, 59)
      };
    }

    const holidays = await Holiday
      .find(filter)
      .sort({ date: 1 })
      .select('-__v');

    await attachReusableHolidayImages(holidays, tenantFilter);

    res.json({
      year: parseInt(year),
      count: holidays.length,
      data: holidays
    });
  } catch (error) {
    console.error('Get holidays by year error:', error);
    res.status(500).json({ message: 'Failed to fetch holidays', error: error.message });
  }
};

// Get upcoming holidays (next 30 days)
exports.getUpcomingHolidays = async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const thirtyDaysFromNow = new Date(today);
    thirtyDaysFromNow.setDate(today.getDate() + 30);

    const tenantFilter = getTenantFilter(req);
    const holidays = await Holiday.find({
      date: { $gte: today, $lte: thirtyDaysFromNow },
      isActive: true,
      ...tenantFilter,
    })
      .sort({ date: 1 })
      .select('-__v');

    await attachReusableHolidayImages(holidays, tenantFilter);

    res.json({
      period: {
        from: today.toISOString().split('T')[0],
        to: thirtyDaysFromNow.toISOString().split('T')[0]
      },
      count: holidays.length,
      data: holidays
    });
  } catch (error) {
    console.error('Get upcoming holidays error:', error);
    res.status(500).json({ message: 'Failed to fetch upcoming holidays', error: error.message });
  }
};

// Get holidays by type
exports.getHolidaysByType = async (req, res) => {
  try {
    const { type } = req.params;
    const validTypes = ['National', 'Festival', 'Regional', 'Religious'];

    if (!validTypes.includes(type)) {
      return res.status(400).json({
        message: `Invalid type. Must be one of: ${validTypes.join(', ')}`
      });
    }

    const tenantFilter = getTenantFilter(req);
    const holidays = await Holiday.find({
      type,
      isActive: true,
      ...tenantFilter,
    })
      .sort({ date: 1 })
      .select('-__v');

    await attachReusableHolidayImages(holidays, tenantFilter);

    res.json({
      type,
      count: holidays.length,
      data: holidays
    });
  } catch (error) {
    console.error('Get holidays by type error:', error);
    res.status(500).json({ message: 'Failed to fetch holidays', error: error.message });
  }
};

// Get single holiday by ID
exports.getHolidayById = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const holiday = await Holiday.findOne({ _id: req.params.id, ...tenantFilter });

    if (!holiday) {
      return res.status(404).json({ message: 'Holiday not found' });
    }

    await attachReusableHolidayImages(holiday, tenantFilter);

    res.json(holiday);
  } catch (error) {
    console.error('Get holiday by ID error:', error);
    res.status(500).json({ message: 'Failed to fetch holiday', error: error.message });
  }
};

// ✅ Single delete: permanently removes holiday + image
exports.deleteHoliday = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);

    const holiday = await Holiday.findOne({ _id: id, ...tenantFilter });
    if (!holiday) {
      return res.status(404).json({
        success: false,
        message: 'Holiday not found'
      });
    }

    // Delete image from Cloudinary if exists and not shared with another holiday
    if (holiday.image && holiday.image.publicId) {
      try {
        const deleted = await deleteCloudinaryImageIfUnused(holiday.image.publicId, holiday._id);
        if (deleted) {
          console.log('🗑️ Holiday image deleted from Cloudinary:', holiday.image.publicId);
        }
      } catch (err) {
        console.error('⚠️ Failed to delete Cloudinary image:', err.message);
        // Continue — don't block holiday deletion if image cleanup fails
      }
    }

    // Permanent delete from DB
    await Holiday.deleteOne({ _id: id, ...tenantFilter });

    res.json({
      success: true,
      message: 'Holiday deleted successfully',
      data: { id: holiday._id, name: holiday.name }
    });

  } catch (error) {
    console.error('Delete holiday error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete holiday',
      error: error.message
    });
  }
};

// Permanent delete holiday
exports.permanentDeleteHoliday = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);

    const holiday = await Holiday.findOne({ _id: id, ...tenantFilter });
    if (!holiday) {
      return res.status(404).json({ message: 'Holiday not found' });
    }

    // Delete image from Cloudinary if exists and not shared with another holiday
    if (holiday.image && holiday.image.publicId) {
      try {
        const deleted = await deleteCloudinaryImageIfUnused(holiday.image.publicId, holiday._id);
        if (deleted) {
          console.log('🗑️ Holiday image permanently deleted:', holiday.image.publicId);
        }
      } catch (err) {
        console.error('Failed to delete holiday image:', err.message);
      }
    }

    await Holiday.deleteOne({ _id: id, ...tenantFilter });

    res.json({
      message: 'Holiday permanently deleted successfully',
      data: { id: holiday._id }
    });
  } catch (error) {
    console.error('Permanent delete holiday error:', error);
    res.status(500).json({ message: 'Failed to permanently delete holiday', error: error.message });
  }
};


// Bulk import holidays from CSV/Excel/JSON file
exports.bulkImportHolidays = async (req, res) => {
  try {
    console.log('📥 Bulk import started');

    if (!req.file) {
      console.log('❌ No file uploaded');
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    console.log('📄 File received:', req.file.originalname, 'Type:', req.file.mimetype, 'Size:', req.file.size);

    const fileBuffer = req.file.buffer;
    const ext = path.extname(req.file.originalname).toLowerCase();
    const mime = (req.file.mimetype || '').toLowerCase();

    const isCsv = ext === '.csv' || mime.includes('csv') || mime === 'text/plain';
    const isExcel = ext === '.xlsx' || ext === '.xls' || mime.includes('spreadsheet') || mime.includes('excel');
    const isJson = ext === '.json' || mime.includes('json');

    const orgId = getTenantId(req);
    const tenantFilter = getTenantFilter(req);

    const rawRows = [];

    // Helper to get field case-insensitively and flexibly
    const getField = (row, ...aliases) => {
      if (!row || typeof row !== 'object') return null;
      for (const alias of aliases) {
        if (row[alias] !== undefined && row[alias] !== null && String(row[alias]).trim() !== '') {
          return String(row[alias]).trim();
        }
      }
      const normAliases = aliases.map(a => a.toLowerCase().replace(/[^a-z0-9]/g, ''));
      for (const key of Object.keys(row)) {
        const normKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (normAliases.includes(normKey)) {
          if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
            return String(row[key]).trim();
          }
        }
      }
      return null;
    };

    // Date parsing helper supporting multiple formats
    const parseDate = (dateVal) => {
      if (!dateVal) return null;
      if (dateVal instanceof Date && !isNaN(dateVal.getTime())) {
        const d = new Date(dateVal);
        d.setHours(0, 0, 0, 0);
        return d;
      }
      const str = String(dateVal).trim();
      const formats = [
        'YYYY-MM-DD', 'YYYY/MM/DD',
        'DD-MM-YYYY', 'DD/MM/YYYY',
        'MM/DD/YYYY', 'MM-DD-YYYY',
        'YYYY-M-D', 'YYYY/M/D',
        'D-M-YYYY', 'D/M/YYYY',
        'M/D/YYYY', 'M-D-YYYY',
        'YYYY-MM-DDTHH:mm:ss.SSSZ',
        'YYYY-MM-DDTHH:mm:ssZ'
      ];
      const m = moment(str, formats, true);
      if (m.isValid()) {
        const d = m.toDate();
        d.setHours(0, 0, 0, 0);
        return d;
      }
      const mLoose = moment(str);
      if (mLoose.isValid()) {
        const d = mLoose.toDate();
        d.setHours(0, 0, 0, 0);
        return d;
      }
      const jsDate = new Date(str);
      if (!isNaN(jsDate.getTime())) {
        jsDate.setHours(0, 0, 0, 0);
        return jsDate;
      }
      return null;
    };

    // Type normalizer (enum: ['National', 'Festival', 'Regional', 'Religious'])
    const normalizeType = (typeVal) => {
      if (!typeVal) return 'Festival';
      const clean = String(typeVal).trim().toLowerCase();
      if (clean.includes('nation') || clean.includes('gazette') || clean.includes('public')) return 'National';
      if (clean.includes('festiv')) return 'Festival';
      if (clean.includes('region')) return 'Regional';
      if (clean.includes('relig')) return 'Religious';
      const cap = clean.charAt(0).toUpperCase() + clean.slice(1);
      if (['National', 'Festival', 'Regional', 'Religious'].includes(cap)) return cap;
      return 'Festival';
    };

    // Category normalizer (enum: ['Mandatory', 'Restricted'])
    const normalizeCategory = (catVal) => {
      if (!catVal) return 'Mandatory';
      const clean = String(catVal).trim().toLowerCase();
      if (clean.includes('restrict') || clean.includes('option') || clean.includes('float')) return 'Restricted';
      return 'Mandatory';
    };

    if (isCsv) {
      console.log('🔄 Processing CSV file');
      const { Readable } = require('stream');

      await new Promise((resolve, reject) => {
        Readable.from(fileBuffer)
          .pipe(csv({
            mapHeaders: ({ header }) => header.trim().replace(/^\ufeff/, ''),
            skipEmptyLines: true,
            trim: true
          }))
          .on('data', (data) => rawRows.push(data))
          .on('end', () => {
            console.log('✅ CSV parsing completed, total rows read:', rawRows.length);
            resolve();
          })
          .on('error', (err) => {
            console.log('❌ CSV parsing error:', err);
            reject(err);
          });
      });

    } else if (isExcel) {
      console.log('🔄 Processing Excel file');
      try {
        const ExcelJS = require('exceljs');
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(fileBuffer);
        const worksheet = workbook.worksheets[0];
        if (worksheet) {
          const headers = [];
          worksheet.eachRow((row, rowNumber) => {
            if (rowNumber === 1) {
              row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
                headers[colNumber] = String(cell.value ?? '').trim();
              });
            } else {
              const obj = {};
              let hasValue = false;
              for (let c = 1; c < headers.length; c++) {
                const h = headers[c];
                if (!h) continue;
                const val = row.getCell(c).value;
                const normalized = val && typeof val === 'object' && val.text !== undefined ? val.text : (val ?? '');
                if (normalized !== '') hasValue = true;
                obj[h] = normalized;
              }
              if (hasValue) rawRows.push(obj);
            }
          });
        }
        console.log('✅ Excel parsing completed, total rows read:', rawRows.length);
      } catch (err) {
        console.error('❌ Excel parsing error:', err);
        return res.status(400).json({ success: false, message: 'Failed to parse Excel file: ' + err.message });
      }

    } else if (isJson) {
      console.log('🔄 Processing JSON file');
      try {
        const jsonData = JSON.parse(fileBuffer.toString('utf-8'));
        const rows = Array.isArray(jsonData) ? jsonData : (jsonData.data || jsonData.holidays || []);
        rows.forEach(r => rawRows.push(r));
        console.log('✅ JSON parsing completed, total rows read:', rawRows.length);
      } catch (err) {
        console.error('❌ JSON parsing error:', err);
        return res.status(400).json({ success: false, message: 'Invalid JSON format: ' + err.message });
      }

    } else {
      console.log('❌ Unsupported file type:', ext, mime);
      return res.status(400).json({
        success: false,
        message: 'Unsupported file type. Please upload a CSV (.csv), Excel (.xlsx/.xls), or JSON (.json) file.'
      });
    }

    if (rawRows.length === 0) {
      console.log('⚠️ No rows found in file');
      return res.status(400).json({ success: false, message: 'The uploaded file is empty or contains no valid rows.' });
    }

    const createdHolidays = [];
    const errors = [];
    const seenDatesInFile = new Set();

    for (let i = 0; i < rawRows.length; i++) {
      const row = rawRows[i];
      const rowNum = i + 2;

      const name = getField(row, 'name', 'holidayName', 'holiday_name', 'title');
      const dateRaw = getField(row, 'date', 'holidayDate', 'holiday_date', 'startDate');
      const description = getField(row, 'description', 'desc', 'notes', 'details') || '';
      const typeRaw = getField(row, 'type', 'holidayType', 'holiday_type');
      const categoryRaw = getField(row, 'category', 'holidayCategory', 'holiday_category');
      const maxAllowedRaw = getField(row, 'maxAllowed', 'max_allowed', 'max');
      const applicableToRaw = getField(row, 'applicableTo', 'applicable_to', 'department', 'departments');
      const imageUrlRaw = getField(row, 'imageUrl', 'image_url', 'image', 'url');

      if (!name) {
        errors.push(`Row ${rowNum}: Holiday name is required`);
        continue;
      }

      if (!dateRaw) {
        errors.push(`Row ${rowNum} ("${name}"): Date is required`);
        continue;
      }

      const parsedDate = parseDate(dateRaw);
      if (!parsedDate) {
        errors.push(`Row ${rowNum} ("${name}"): Invalid date "${dateRaw}". Use YYYY-MM-DD or DD-MM-YYYY`);
        continue;
      }

      const dateStr = parsedDate.toISOString().split('T')[0];
      if (seenDatesInFile.has(dateStr)) {
        errors.push(`Row ${rowNum} ("${name}"): Duplicate date ${dateStr} within uploaded file`);
        continue;
      }
      seenDatesInFile.add(dateStr);

      const type = normalizeType(typeRaw);
      const category = normalizeCategory(categoryRaw);

      let maxAllowed = null;
      if (category === 'Restricted') {
        const parsedMax = parseInt(maxAllowedRaw, 10);
        maxAllowed = (!isNaN(parsedMax) && parsedMax >= 1) ? parsedMax : null;
      }

      let applicableTo = ['all'];
      if (applicableToRaw) {
        const parts = String(applicableToRaw).split(/[,;]/).map(s => s.trim()).filter(Boolean);
        if (parts.length > 0) applicableTo = parts;
      }

      // Check if duplicate holiday exists in DB for this organization
      const startOfDay = new Date(parsedDate);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(parsedDate);
      endOfDay.setHours(23, 59, 59, 999);

      try {
        const existing = await Holiday.findOne({
          date: { $gte: startOfDay, $lte: endOfDay },
          ...tenantFilter
        });

        if (existing) {
          errors.push(`Row ${rowNum}: Holiday "${existing.name}" already exists on ${dateStr}`);
          continue;
        }

        const holidayPayload = {
          organization: orgId || null,
          name,
          date: parsedDate,
          description,
          type,
          category,
          maxAllowed,
          applicableTo,
          createdBy: req.user?._id
        };

        if (imageUrlRaw) {
          holidayPayload.image = {
            url: imageUrlRaw,
            publicId: null,
            format: imageUrlRaw.split('.').pop()?.split('?')[0] || 'jpg',
            uploadedAt: new Date()
          };
        } else {
          const reusedImage = await findReusableHolidayImage(name, tenantFilter);
          if (reusedImage) {
            holidayPayload.image = reusedImage;
          }
        }

        const holiday = await Holiday.create(holidayPayload);
        createdHolidays.push(holiday);
      } catch (err) {
        errors.push(`Row ${rowNum} ("${name}"): ${err.message}`);
      }
    }

    console.log(`📊 Bulk import finished: ${createdHolidays.length} created, ${errors.length} failed/skipped`);

    const hasSuccess = createdHolidays.length > 0;
    const statusCode = hasSuccess ? 201 : 400;

    return res.status(statusCode).json({
      success: hasSuccess,
      message: hasSuccess
        ? `Bulk import completed: ${createdHolidays.length} holiday(s) imported${errors.length > 0 ? `, ${errors.length} skipped` : ''}`
        : 'Failed to import holidays. Please check the errors below.',
      imported: createdHolidays.length,
      errors: errors.length,
      data: createdHolidays,
      failed: errors
    });

  } catch (error) {
    console.error('🔥 Bulk import error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to import holidays',
      error: error.message
    });
  }
};


// Export holidays as CSV
exports.exportHolidays = async (req, res) => {
  try {
    const { format = 'csv', year } = req.query;

    let filter = { isActive: true, ...getTenantFilter(req) };
    if (year) {
      const startDate = new Date(parseInt(year), 0, 1);
      const endDate = new Date(parseInt(year) + 1, 0, 1);
      filter.date = { $gte: startDate, $lt: endDate };
    }

    const holidays = await Holiday.find(filter).sort({ date: 1 });

    if (format === 'csv') {
      const records = holidays.map(holiday => ({
        name: holiday.name,
        date: moment(holiday.date).format('YYYY-MM-DD'),
        description: holiday.description || '',
        type: holiday.type,
        category: holiday.category || 'Mandatory',
        maxAllowed: holiday.maxAllowed !== null && holiday.maxAllowed !== undefined ? holiday.maxAllowed : '',
        applicableTo: Array.isArray(holiday.applicableTo) ? holiday.applicableTo.join(', ') : 'all',
        imageUrl: holiday.image?.url || ''
      }));

      // Generate CSV string directly in memory
      const headers = ['name', 'date', 'type', 'category', 'maxAllowed', 'description', 'applicableTo', 'imageUrl'];
      const escapeCsv = (val) => {
        if (val === null || val === undefined) return '';
        const str = String(val);
        if (str.includes(',') || str.includes('"') || str.includes('\n')) {
          return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
      };

      const csvLines = [headers.join(',')];
      for (const rec of records) {
        csvLines.push([
          escapeCsv(rec.name),
          escapeCsv(rec.date),
          escapeCsv(rec.type),
          escapeCsv(rec.category),
          escapeCsv(rec.maxAllowed),
          escapeCsv(rec.description),
          escapeCsv(rec.applicableTo),
          escapeCsv(rec.imageUrl)
        ].join(','));
      }
      const csvOutput = csvLines.join('\r\n');

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="holidays_${year || 'all'}.csv"`);
      return res.status(200).send(csvOutput);
    } else {
      // JSON export
      return res.json({
        success: true,
        exportedAt: new Date().toISOString(),
        count: holidays.length,
        data: holidays
      });
    }
  } catch (error) {
    console.error('Export holidays error:', error);
    res.status(500).json({ success: false, message: 'Failed to export holidays', error: error.message });
  }
};

// ✅ NEW: Get holidays by category (Mandatory / Restricted)
exports.getHolidaysByCategory = async (req, res) => {
  try {
    const { category } = req.params;
    const { year } = req.query;

    const validCategories = ['Mandatory', 'Restricted'];
    if (!validCategories.includes(category)) {
      return res.status(400).json({
        message: `Invalid category. Must be one of: ${validCategories.join(', ')}`
      });
    }

    const tenantFilter = getTenantFilter(req);
    const filter = { category, isActive: true, ...tenantFilter };

    if (year) {
      const startDate = new Date(parseInt(year), 0, 1);
      const endDate = new Date(parseInt(year) + 1, 0, 1);
      filter.date = { $gte: startDate, $lt: endDate };
    }

    const holidays = await Holiday.find(filter)
      .sort({ date: 1 })
      .select('-__v');

    await attachReusableHolidayImages(holidays, tenantFilter);

    res.json({
      success: true,
      category,
      year: year || 'All',
      count: holidays.length,
      data: holidays
    });
  } catch (error) {
    console.error('Get holidays by category error:', error);
    res.status(500).json({
      message: 'Failed to fetch holidays by category',
      error: error.message
    });
  }
};

// ✅ NEW: Get restricted holiday summary
exports.getRestrictedHolidaySummary = async (req, res) => {
  try {
    const { year = new Date().getFullYear() } = req.query;

    const startDate = new Date(parseInt(year), 0, 1);
    const endDate = new Date(parseInt(year) + 1, 0, 1);

    const tenantFilter = getTenantFilter(req);

    const restrictedHolidays = await Holiday.find({
      category: 'Restricted',
      isActive: true,
      date: { $gte: startDate, $lt: endDate },
      ...tenantFilter,
    }).sort({ date: 1 }).select('-__v');

    const mandatoryHolidays = await Holiday.find({
      category: 'Mandatory',
      isActive: true,
      date: { $gte: startDate, $lt: endDate },
      ...tenantFilter,
    }).sort({ date: 1 }).select('-__v');

    await attachReusableHolidayImages([...restrictedHolidays, ...mandatoryHolidays], tenantFilter);

    // Calculate employee's own usage for the requested year if authenticated
    let myUsage = null;
    const userId = req.user?._id || req.user?.id;
    if (userId) {
      const RestrictedHolidayUsage = require('../models/RestrictedHolidayUsage');
      const usedRecords = await RestrictedHolidayUsage.find({
        employee: userId,
        year: parseInt(year)
      }).populate('holiday', 'name date');

      const userQuota = 2;
      myUsage = {
        quota: userQuota,
        used: usedRecords.length,
        remaining: Math.max(0, userQuota - usedRecords.length),
        carryForward: 0,
        usedHolidays: usedRecords.map(r => ({
          holidayId: r.holiday?._id || r.holiday,
          name: r.holiday?.name,
          date: r.date,
          action: r.action
        }))
      };
    }

    res.json({
      success: true,
      year: parseInt(year),
      summary: {
        totalMandatory: mandatoryHolidays.length,
        totalRestricted: restrictedHolidays.length,
        maxSelectable: 2,
        annualQuota: 2,
        carryForwardAllowed: false,
        policy: 'One employee can take only two restricted holidays per calendar year. No carry-forward to next year.'
      },
      myUsage,
      mandatory: mandatoryHolidays,
      restricted: restrictedHolidays
    });
  } catch (error) {
    console.error('Get restricted holiday summary error:', error);
    res.status(500).json({
      message: 'Failed to fetch restricted holiday summary',
      error: error.message
    });
  }
};

// Get holiday statistics
exports.getHolidayStats = async (req, res) => {
  try {
    const { year } = req.query;
    const tenantFilter = getTenantFilter(req);

    let matchStage = { isActive: true, ...tenantFilter };
    if (year) {
      const startDate = new Date(parseInt(year), 0, 1);
      const endDate = new Date(parseInt(year) + 1, 0, 1);
      matchStage.date = { $gte: startDate, $lt: endDate };
    }

    // ✅ Stats by type
    const typeStats = await Holiday.aggregate([
      { $match: matchStage },
      { $group: { _id: '$type', count: { $sum: 1 } } },
      { $project: { _id: 0, type: '$_id', count: 1 } }
    ]);

    // ✅ NEW: Stats by category
    const categoryStats = await Holiday.aggregate([
      { $match: matchStage },
      { $group: { _id: '$category', count: { $sum: 1 } } },
      { $project: { _id: 0, category: '$_id', count: 1 } }
    ]);

    const total = await Holiday.countDocuments(matchStage);

    res.json({
      year: year || 'All',
      totalHolidays: total,
      byCategory: categoryStats,   // ✅ NEW
      byType: typeStats,
      generatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('Get holiday stats error:', error);
    res.status(500).json({ message: 'Failed to fetch statistics', error: error.message });
  }
};



// ✅ NEW: Get holiday image
exports.getHolidayImage = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantFilter = getTenantFilter(req);

    const holiday = await Holiday.findOne({ _id: id, ...tenantFilter }).select('image name');
    if (!holiday) {
      return res.status(404).json({ message: 'Holiday not found' });
    }

    await attachReusableHolidayImages(holiday, tenantFilter);

    if (!holiday.image || !holiday.image.url) {
      return res.status(404).json({ message: 'Holiday has no image' });
    }

    res.json({
      success: true,
      data: {
        holidayId: holiday._id,
        holidayName: holiday.name,
        image: holiday.image
      }
    });
  } catch (error) {
    console.error('Get holiday image error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch holiday image',
      error: error.message
    });
  }
};