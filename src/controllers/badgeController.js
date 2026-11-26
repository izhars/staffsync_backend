const Badge = require('../models/Badge');
const { uploadToCloudinary, deleteFromCloudinary } = require('../middleware/upload');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');

// ✅ Create Badge (Upload to Cloudinary)
exports.createBadge = async (req, res) => {
  try {
    const { name, description } = req.body;
    const orgId = getTenantId(req);

    if (!req.file) {
      return res.status(400).json({ 
        success: false, 
        message: 'Please upload a badge image' 
      });
    }

    let cloudinaryResult;
    try {
      cloudinaryResult = await uploadToCloudinary(req.file.buffer, 'badge', {
        folder: 'badges',
        resource_type: 'image',
        transformation: [
          { width: 300, height: 300, crop: 'fill' },
          { quality: 'auto', fetch_format: 'auto' }
        ]
      });
    } catch (cloudinaryError) {
      console.error('Cloudinary upload error:', cloudinaryError);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to upload image to Cloudinary',
        error: cloudinaryError.message 
      });
    }

    const badge = await Badge.create({
      name,
      description,
      organization: orgId,
      imageUrl: cloudinaryResult.url,
      cloudinaryId: cloudinaryResult.publicId,
    });

    res.status(201).json({ 
      success: true, 
      message: 'Badge created successfully',
      data: badge 
    });

  } catch (err) {
    console.error('Create badge error:', err);
    res.status(500).json({ 
      success: false, 
      message: 'Server Error', 
      error: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  }
};

// ✅ Get all badges
exports.getBadges = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const badges = await Badge.find(tenantFilter).sort({ createdAt: -1 });
    res.json({ 
      success: true, 
      count: badges.length, 
      data: badges 
    });
  } catch (err) {
    console.error('Get badges error:', err);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch badges',
      error: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  }
};

// ✅ Delete badge
exports.deleteBadge = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const badge = await Badge.findOne({ _id: req.params.id, ...tenantFilter });
    
    if (!badge) {
      return res.status(404).json({ 
        success: false, 
        message: 'Badge not found' 
      });
    }

    if (badge.cloudinaryId) {
      try {
        await deleteFromCloudinary(badge.cloudinaryId);
      } catch (cloudinaryError) {
        console.error('Failed to delete from Cloudinary:', cloudinaryError);
      }
    }

    await badge.deleteOne();

    res.json({ 
      success: true, 
      message: 'Badge deleted successfully' 
    });

  } catch (err) {
    console.error('Delete badge error:', err);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to delete badge',
      error: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  }
};

// ✅ Update Badge
exports.updateBadge = async (req, res) => {
  try {
    const { name, description } = req.body;
    const tenantFilter = getTenantFilter(req);

    const badge = await Badge.findOne({ _id: req.params.id, ...tenantFilter });

    if (!badge) {
      return res.status(404).json({
        success: false,
        message: 'Badge not found',
      });
    }

    if (name !== undefined) {
      badge.name = name.trim();
    }

    if (description !== undefined) {
      badge.description = description.trim();
    }

    if (req.file) {
      let cloudinaryResult;
      try {
        if (badge.cloudinaryId) {
          await deleteFromCloudinary(badge.cloudinaryId).catch(() => {});
        }
        cloudinaryResult = await uploadToCloudinary(req.file.buffer, 'badge', {
          folder: 'badges',
          resource_type: 'image',
          transformation: [
            { width: 300, height: 300, crop: 'fill' },
            { quality: 'auto', fetch_format: 'auto' },
          ],
        });
        badge.imageUrl = cloudinaryResult.url;
        badge.cloudinaryId = cloudinaryResult.publicId;
      } catch (cloudinaryError) {
        console.error('Cloudinary re-upload error:', cloudinaryError);
        return res.status(500).json({
          success: false,
          message: 'Failed to update badge image',
        });
      }
    }

    await badge.save();

    res.json({
      success: true,
      message: 'Badge updated successfully',
      data: badge,
    });
  } catch (err) {
    console.error('Update badge error:', err);
    res.status(500).json({
      success: false,
      message: 'Failed to update badge',
      error: process.env.NODE_ENV === 'development' ? err.message : undefined,
    });
  }
};
