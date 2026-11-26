const Token = require('../models/Token');
const User = require('../models/User');
const { getTenantFilter } = require('../utils/tenantFilter');

// ----------------------------------
// 📜 Get all active tokens
// ----------------------------------
exports.getAllTokens = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);

    let query = {};
    if (tenantFilter.organization) {
      // Find all users belonging to this organization
      const tenantUsers = await User.find({ organization: tenantFilter.organization }).select('_id').lean();
      const tenantUserIds = tenantUsers.map((u) => u._id);

      query = {
        $or: [
          { organization: tenantFilter.organization },
          { user: { $in: tenantUserIds } },
        ],
      };
    }

    const tokens = await Token.find(query)
      .populate('user', 'firstName lastName email role employeeId department designation')
      .sort({ updatedAt: -1 });

    // Filter out any dangling tokens without valid user reference
    const validTokens = tokens.filter((t) => t.user);

    res.status(200).json({
      success: true,
      count: validTokens.length,
      data: validTokens,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ----------------------------------
// 👤 Get token by user ID
// ----------------------------------
exports.getTokenByUser = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);

    if (tenantFilter.organization) {
      const tenantUser = await User.findOne({
        _id: req.params.userId,
        organization: tenantFilter.organization,
      }).select('_id');

      if (!tenantUser) {
        return res.status(404).json({
          success: false,
          message: 'Token not found for this user',
        });
      }
    }

    const token = await Token.findOne({ user: req.params.userId })
      .populate('user', 'firstName lastName email role employeeId department designation');

    if (!token) {
      return res.status(404).json({
        success: false,
        message: 'Token not found for this user',
      });
    }

    res.status(200).json({
      success: true,
      data: token,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ----------------------------------
// ❌ Delete token by token ID
// ----------------------------------
exports.deleteTokenById = async (req, res) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const tokenDoc = await Token.findById(req.params.tokenId).populate('user', 'organization');

    if (!tokenDoc) {
      return res.status(404).json({
        success: false,
        message: 'Token not found',
      });
    }

    // Multi-tenant check
    if (tenantFilter.organization) {
      const tokenOrgId =
        tokenDoc.organization?.toString() ||
        tokenDoc.user?.organization?.toString();

      if (tokenOrgId !== tenantFilter.organization.toString()) {
        return res.status(404).json({
          success: false,
          message: 'Token not found',
        });
      }
    }

    // 🔐 Security check
    // HR/SuperAdmin can delete any token within their organization
    // Normal user can delete only their own token
    const isTenantAdmin = [
      'superadmin',
      'hr_admin',
      'hr',
      'platform_superadmin',
      'platform_admin',
    ].includes(req.user.role);

    if (
      !isTenantAdmin &&
      tokenDoc.user?._id?.toString() !== req.user._id.toString()
    ) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this token',
      });
    }

    await tokenDoc.deleteOne();

    res.status(200).json({
      success: true,
      message: 'Token deleted successfully',
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
