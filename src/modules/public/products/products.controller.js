const db = require('../../../config/db');
const { getActivePromotions, calculateBestPrice } = require('../../../utils/promotion-helper');

/**
 * [GET] /products - Shop listing page
 */
exports.renderShop = async (req, res, next) => {
    try {
        const { q, category, sort = 'newest', minPrice, maxPrice } = req.query;
        let { origin, status } = req.query;
        const limit = 12;
        // page=0, page=-1, page=abc... đều về trang 1 (skip âm làm Prisma ném lỗi 500)
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const skip = (page - 1) * limit;

        const where = { status: 'published' };

        if (q) {
            where.OR = [
                { name: { contains: q, mode: 'insensitive' } },
                { sku: { contains: q, mode: 'insensitive' } }
            ];
        }

        if (category && String(category).includes(',')) {
            // Nhiều danh mục cùng lúc (dùng cho bộ sưu tập ở trang chủ), ví dụ ?category=tao-nhap-khau,nho-nhap-khau
            const slugs = String(category).split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10);
            const cats = await db.category.findMany({ where: { slug: { in: slugs }, is_active: true }, select: { id: true } });
            const ids = cats.map((c) => c.id);
            where.AND = [{ OR: [{ category_id: { in: ids } }, { categories: { some: { category_id: { in: ids } } } }] }];
        } else if (category) {
            const selectedCategory = await db.category.findUnique({
                where: { slug: category },
                select: { id: true }
            });
            if (selectedCategory) {
                const subCategories = await db.category.findMany({
                    where: { parent_id: selectedCategory.id, is_active: true },
                    select: { id: true }
                });
                const categoryIds = [selectedCategory.id, ...subCategories.map(c => c.id)];
                where.AND = [{
                    OR: [
                        { category_id: { in: categoryIds } },
                        { categories: { some: { category_id: { in: categoryIds } } } }
                    ]
                }];
            } else {
                where.category = { slug: category };
            }
        }

        if (origin) {
            if (!Array.isArray(origin)) origin = [origin];
            where.origin_country = { in: origin };
        }

        if (minPrice || maxPrice) {
            where.price = {};
            if (minPrice) where.price.gte = parseFloat(minPrice);
            if (maxPrice) where.price.lte = parseFloat(maxPrice);
        }

        if (status) {
            if (!Array.isArray(status)) status = [status];
            if (status.includes('in_stock')) {
                where.stock_quantity = { gt: 0 };
            }
            if (status.includes('on_sale')) {
                where.sale_price = { not: null };
            }
            if (status.includes('new_arrival')) {
                const thirtyDaysAgo = new Date();
                thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
                where.created_at = { gte: thirtyDaysAgo };
            }
        }

        let orderBy = { created_at: 'desc' };
        if (sort === 'price_asc') orderBy = { price: 'asc' };
        else if (sort === 'price_desc') orderBy = { price: 'desc' };
        else if (sort === 'name') orderBy = { name: 'asc' };

        const [products, total, categories, distinctOrigins] = await Promise.all([
            db.product.findMany({
                where,
                include: {
                    images: { where: { is_thumbnail: true }, take: 1 },
                    category: { select: { name: true, slug: true } },
                    categories: true
                },
                orderBy,
                skip,
                take: limit
            }),
            db.product.count({ where }),
            db.category.findMany({ 
                where: { is_active: true }, 
                include: { _count: { select: { product_categories: { where: { product: { status: 'published' } } } } } },
                orderBy: [
                    { sort_order: 'asc' },
                    { name: 'asc' }
                ]
            }),
            db.product.groupBy({
                by: ['origin_country'],
                _count: { origin_country: true },
                where: { origin_country: { not: null }, status: 'published' }
            })
        ]);
        
        const activePromotions = await getActivePromotions();
        const productsWithBestPrice = products.map(p => ({
            ...p,
            ...calculateBestPrice(p, activePromotions)
        }));

        // Build category tree for sidebar filter
        const parentCats = categories.filter(cat => !cat.parent_id);
        const childCats = categories.filter(cat => cat.parent_id);
        parentCats.forEach(parent => {
            parent.children = childCats.filter(child => child.parent_id === parent.id);
            parent.groupProductCount = parent._count.product_categories
                + parent.children.reduce((sum, child) => sum + child._count.product_categories, 0);
        });
 
        res.render('public/products/shop', {
            title: q ? `Tìm kiếm: "${q}"` : (category ? `Danh mục: ${category}` : 'Tất cả sản phẩm'),
            metaDesc: 'Khám phá hàng trăm loại trái cây nhập khẩu cao cấp tại Hải Anh Fruit.',
            products: productsWithBestPrice,
            total,
            totalPages: Math.ceil(total / limit),
            currentPage: page,
            categories: parentCats,
            distinctOrigins,
            filters: { 
                q: q || '', 
                category: category || '', 
                sort,
                origin: origin || [],
                status: status || [],
                minPrice: minPrice || '',
                maxPrice: maxPrice || ''
            },
            layout: 'layouts/main'
        });
    } catch (error) {
        next(error);
    }
};

/**
 * [GET] /product/:slug - Product detail page
 */
exports.renderDetail = async (req, res, next) => {
    try {
        const { slug } = req.params;
        const product = await db.product.findUnique({
            where: { slug },
            include: {
                images: { orderBy: { sort_order: 'asc' } },
                category: true,
                categories: { include: { category: true } },
                reviews: {
                    where: { is_approved: true },
                    orderBy: { created_at: 'desc' }
                }
            }
        });

        if (!product) {
            return res.status(404).render('public/pages/404', { title: 'Không tìm thấy', layout: 'layouts/main' });
        }

        // Fetch parent category if exists
        if (product.category && product.category.parent_id) {
            product.category.parent = await db.category.findUnique({
                where: { id: product.category.parent_id }
            });
        }

        // Calculate average rating
        const avgRating = product.reviews.length > 0 
            ? (product.reviews.reduce((sum, r) => sum + r.rating, 0) / product.reviews.length).toFixed(1)
            : 0;
        
        product.avg_rating = parseFloat(avgRating);
        product.review_count = product.reviews.length;

        const productCategoryIds = product.categories.length
            ? product.categories.map(item => item.category_id)
            : [product.category_id];

        // Fetch a pool of 20 products sharing at least one category then shuffle for randomness
        const relatedPool = await db.product.findMany({
            where: {
                OR: [
                    { category_id: { in: productCategoryIds } },
                    { categories: { some: { category_id: { in: productCategoryIds } } } }
                ],
                id: { not: product.id },
                status: 'published',
                stock_quantity: { gt: 0 }
            },
            include: {
                images: { where: { is_thumbnail: true }, take: 1 },
                categories: true
            },
            take: 20
        });

        // Shuffle the pool and pick 6
        const shuffled = relatedPool.sort(() => Math.random() - 0.5);
        let relatedProducts = shuffled.slice(0, 6);

        // If we have fewer than 4, pad with other-category products
        if (relatedProducts.length < 4) {
            const extraProducts = await db.product.findMany({
                where: {
                    NOT: {
                        OR: [
                            { category_id: { in: productCategoryIds } },
                            { categories: { some: { category_id: { in: productCategoryIds } } } }
                        ]
                    },
                    id: { notIn: [product.id, ...relatedProducts.map(p => p.id)] },
                    status: 'published',
                    stock_quantity: { gt: 0 }
                },
                include: {
                    images: { where: { is_thumbnail: true }, take: 1 },
                    categories: true
                },
                take: 6 - relatedProducts.length,
                orderBy: { created_at: 'desc' }
            });
            relatedProducts = [...relatedProducts, ...extraProducts];
        }

        const baseUrl = `${req.protocol}://${req.get('host')}`;

        const activePromotions = await getActivePromotions();
        const bestPriceData = calculateBestPrice(product, activePromotions);

        // Fetch promotion campaigns that apply directly (for display/list)
        const productPromotions = activePromotions.filter(promo => {
            if (promo.target_type === 'all') return true;
            if (promo.target_type === 'category' && promo.categories.some(c => productCategoryIds.includes(c.category_id))) return true;
            if (promo.target_type === 'product' && promo.products.some(p => p.product_id === product.id)) return true;
            return false;
        });

        let isWishlisted = false;
        if (req.session.user) {
            const customer = await db.customer.findUnique({ where: { user_id: req.session.user.id } });
            if (customer) {
                const wishItem = await db.wishlist.findUnique({
                    where: {
                        customer_id_product_id: {
                            customer_id: customer.id,
                            product_id: product.id
                        }
                    }
                });
                isWishlisted = !!wishItem;
            }
        }

        // Convert to plain object to ensure all fields (including description, nutritional_info) are accessible in the view
        const productPlain = JSON.parse(JSON.stringify(product));

        res.render('public/products/detail', {
            title: product.name,
            metaDesc: product.short_description || `Mua ${product.name} tươi ngon tại Hải Anh Fruit`,
            product: { ...productPlain, ...bestPriceData, isWishlisted },
            relatedProducts: relatedProducts.map(p => ({
                ...p,
                ...calculateBestPrice(p, activePromotions)
            })),
            productPromotions,
            baseUrl,
            layout: 'layouts/main'
        });
    } catch (error) {
        next(error);
    }
};
/**
 * [GET] /product/:id/review - Endpoint này chỉ nhận POST để gửi đánh giá.
 * Bot/trình duyệt lỡ GET vào đây thì chuyển hướng về trang sản phẩm tương ứng thay vì 404.
 */
exports.redirectReviewPage = async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const product = Number.isInteger(id)
        ? await db.product.findUnique({ where: { id }, select: { slug: true } })
        : null;

    if (product) {
        return res.redirect(301, `/product/${product.slug}`);
    }
    return res.status(404).render('public/pages/404', { title: 'Không tìm thấy', layout: 'layouts/main' });
};

/**
 * [POST] /product/:id/review - Submit product review
 */
exports.submitReview = async (req, res, next) => {
    try {
        const product_id = parseInt(req.params.id);
        const { customer_name, rating, content } = req.body;

        if (!customer_name || !rating) {
            return res.status(400).json({ success: false, message: 'Vui lòng nhập tên và số sao đánh giá.' });
        }

        await db.review.create({
            data: {
                product_id,
                customer_name,
                rating: parseInt(rating),
                content,
                is_approved: true // 100% visible immediately by default
            }
        });

        res.json({ 
            success: true, 
            message: 'Cảm ơn bạn đã đánh giá sản phẩm!' 
        });
    } catch (error) {
        console.error('Submit review error:', error);
        res.status(500).json({ success: false, message: 'Có lỗi xảy ra, vui lòng thử lại sau.' });
    }
};
