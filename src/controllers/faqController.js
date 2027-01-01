// controllers/faqController.js
const FAQCategory = require('../models/FaqCategory');
const FAQ = require('../models/Faq');
const AppError = require('../utils/appError');
const { getTenantFilter, getTenantId } = require('../utils/tenantFilter');
const {
  createCategorySchema,
  updateCategorySchema,
  createFaqSchema,
  updateFaqSchema,
} = require('../validators/faqValidator');

// ---------- Helper: Pagination ----------
const paginate = async (Model, query, options = {}) => {
  const page = Math.max(1, parseInt(options.page) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(options.limit) || 20));
  const skip = (page - 1) * limit;

  const total = await Model.countDocuments(query);
  const docs = await Model.find(query)
    .sort(options.sort || { order: 1, createdAt: -1 })
    .skip(skip)
    .limit(limit);

  return {
    data: docs,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  };
};

// ---------- CATEGORY CRUD ----------
exports.getAllCategories = async (req, res, next) => {
  try {
    const { includeInactive } = req.query;
    const tenantFilter = getTenantFilter(req);
    const faqFilter = { ...tenantFilter };
    if (includeInactive !== 'true') {
      faqFilter.isActive = true;
    }

    const [categories, allFaqs] = await Promise.all([
      FAQCategory.find(tenantFilter).sort({ order: 1 }).lean(),
      FAQ.find(faqFilter)
        .sort({ order: 1 })
        .select('question answer tags order language isActive category _id')
        .lean(),
    ]);

    const faqsByCat = new Map();
    for (const faq of allFaqs) {
      const key = String(faq.category);
      if (!faqsByCat.has(key)) faqsByCat.set(key, []);
      faqsByCat.get(key).push(faq);
    }

    const populated = categories.map((cat) => ({
      _id: cat._id,
      name: cat.name,
      description: cat.description,
      order: cat.order,
      faqs: faqsByCat.get(String(cat._id)) || [],
      createdAt: cat.createdAt,
    }));

    const result = includeInactive === 'true'
      ? populated
      : populated.filter(cat => cat.faqs.length > 0);

    res.json(result);
  } catch (err) {
    next(err);
  }
};

exports.getCategoryList = async (req, res, next) => {
  try {
    const tenantFilter = getTenantFilter(req);
    const categories = await FAQCategory.find(tenantFilter)
      .sort({ order: 1 })
      .select('_id name description order createdAt');

    res.json(categories);
  } catch (err) {
    next(err);
  }
};

exports.addCategory = async (req, res, next) => {
  try {
    const { error, value } = createCategorySchema.validate(req.body);
    if (error) return next(new AppError(error.details[0].message, 400));
    const tenantFilter = getTenantFilter(req);
    const orgId = getTenantId(req);

    const existing = await FAQCategory.findOne({ name: value.name, ...tenantFilter });
    if (existing) return next(new AppError('Category already exists', 409));

    const category = await FAQCategory.create({ ...value, organization: orgId });
    res.status(201).json(category);
  } catch (err) {
    next(err);
  }
};

exports.updateCategory = async (req, res, next) => {
  try {
    const { categoryId } = req.params;
    const { error, value } = updateCategorySchema.validate(req.body);
    if (error) return next(new AppError(error.details[0].message, 400));
    const tenantFilter = getTenantFilter(req);

    if (value.name) {
      const exists = await FAQCategory.findOne({
        name: value.name,
        _id: { $ne: categoryId },
        ...tenantFilter,
      });
      if (exists) return next(new AppError('Category name already taken', 409));
    }

    const category = await FAQCategory.findOneAndUpdate(
      { _id: categoryId, ...tenantFilter },
      value,
      { new: true, runValidators: true }
    );

    if (!category) return next(new AppError('Category not found', 404));

    res.json(category);
  } catch (err) {
    next(err);
  }
};

exports.deleteCategory = async (req, res, next) => {
  try {
    const { categoryId } = req.params;
    const tenantFilter = getTenantFilter(req);

    const category = await FAQCategory.findOne({ _id: categoryId, ...tenantFilter });
    if (!category) return next(new AppError('Category not found', 404));

    await FAQ.deleteMany({ category: categoryId, ...tenantFilter });
    await category.deleteOne();

    res.status(204).send();
  } catch (err) {
    next(err);
  }
};

// ---------- FAQ CRUD ----------
exports.addFaqToCategory = async (req, res, next) => {
  try {
    const { categoryId } = req.params;
    const { error, value } = createFaqSchema.validate(req.body);
    if (error) return next(new AppError(error.details[0].message, 400));
    const tenantFilter = getTenantFilter(req);
    const orgId = getTenantId(req);

    const category = await FAQCategory.findOne({ _id: categoryId, ...tenantFilter });
    if (!category) return next(new AppError('Category not found', 404));

    const faq = await FAQ.create({ ...value, category: categoryId, organization: orgId });
    res.status(201).json(faq);
  } catch (err) {
    next(err);
  }
};

exports.updateFaq = async (req, res, next) => {
  try {
    const { faqId } = req.params;
    const { error, value } = updateFaqSchema.validate(req.body);
    if (error) return next(new AppError(error.details[0].message, 400));
    const tenantFilter = getTenantFilter(req);

    const faq = await FAQ.findOneAndUpdate(
      { _id: faqId, ...tenantFilter },
      value,
      { new: true, runValidators: true }
    );

    if (!faq) return next(new AppError('FAQ not found', 404));

    res.json(faq);
  } catch (err) {
    next(err);
  }
};

exports.deleteFaq = async (req, res, next) => {
  try {
    const { faqId } = req.params;
    const { permanent } = req.query;
    const tenantFilter = getTenantFilter(req);

    let faq;
    if (permanent === 'true') {
      faq = await FAQ.findOneAndDelete({ _id: faqId, ...tenantFilter });
    } else {
      faq = await FAQ.findOneAndUpdate(
        { _id: faqId, ...tenantFilter },
        { isActive: false },
        { new: true }
      );
    }

    if (!faq) return next(new AppError('FAQ not found', 404));

    res.status(204).send();
  } catch (err) {
    next(err);
  }
};

// ---------- REORDER FAQs ----------
exports.reorderFaqs = async (req, res, next) => {
  try {
    const { categoryId } = req.params;
    const { order } = req.body;
    const tenantFilter = getTenantFilter(req);

    if (!Array.isArray(order) || order.length === 0) {
      return next(new AppError('Invalid order array', 400));
    }

    const category = await FAQCategory.findOne({ _id: categoryId, ...tenantFilter });
    if (!category) return next(new AppError('Category not found', 404));

    const updates = order.map(({ faqId, order: newOrder }) => ({
      updateOne: {
        filter: { _id: faqId, category: categoryId, ...tenantFilter },
        update: { order: newOrder },
      },
    }));

    await FAQ.bulkWrite(updates);
    res.json({ message: 'FAQs reordered successfully' });
  } catch (err) {
    next(err);
  }
};

// ---------- SEARCH ----------
exports.searchFaqs = async (req, res, next) => {
  try {
    const { q, category, tags, language, page, limit } = req.query;
    const tenantFilter = getTenantFilter(req);

    const filter = { isActive: true, ...tenantFilter };

    if (category) filter.category = category;
    if (language) filter.language = language;
    if (tags) {
      const tagArray = tags.split(',').map(t => t.trim());
      filter.tags = { $all: tagArray };
    }
    if (q) {
      filter.$text = { $search: q };
    }

    const { data, pagination } = await paginate(FAQ, filter, {
      page,
      limit,
      sort: { order: 1, createdAt: -1 },
    });

    const populated = await Promise.all(
      data.map(async (faq) => {
        const cat = await FAQCategory.findOne({ _id: faq.category, ...tenantFilter }).select('name');
        return {
          ...faq.toObject(),
          category: cat ? { _id: cat._id, name: cat.name } : null,
        };
      })
    );

    res.json({ data: populated, pagination });
  } catch (err) {
    next(err);
  }
};
