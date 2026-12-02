const prisma = require('../../config/db');

/**
 * [GET] /admin/settings/pages
 */
const renderPagesList = async (req, res, next) => {
    try {
        const pages = await prisma.setting.findMany({
            where: { group_key: 'static_page' }
        });

        res.render('admin/settings/pages', {
            title: 'Quản lý Trang tĩnh',
            pages,
            layout: 'layouts/admin'
        });
    } catch (error) {
        next(error);
    }
};

/**
 * [GET] /admin/settings/pages/edit/:key
 */
const renderEditPage = async (req, res, next) => {
    try {
        const { key } = req.params;
        const page = await prisma.setting.findUnique({
            where: { key }
        });

        if (!page) {
            req.flash('error_msg', 'Không tìm thấy trang.');
            return res.redirect('/admin/settings/pages');
        }

        res.render('admin/settings/edit_page', {
            title: `Chỉnh sửa: ${page.description || page.key}`,
            page,
            layout: 'layouts/admin'
        });
    } catch (error) {
        next(error);
    }
};

/**
 * [POST] /admin/settings/pages/edit/:key
 */
const updatePage = async (req, res, next) => {
    try {
        const { key } = req.params;
        const { value } = req.body;

        await prisma.setting.update({
            where: { key },
            data: { value }
        });

        req.flash('success_msg', 'Cập nhật nội dung trang thành công!');
        res.redirect('/admin/settings/pages');
    } catch (error) {
        next(error);
    }
};

const widgetSettings = require('./widget-settings.service');

const WIDGET_DESC = {
    'widget.show_call': 'Hiện nút Gọi ngay',
    'widget.show_zalo': 'Hiện nút Zalo',
    'widget.show_chat': 'Hiện nút Nhắn tin để được tư vấn'
};

/**
 * [GET] /admin/settings/widgets
 */
const renderWidgets = async (req, res, next) => {
    try {
        const s = await widgetSettings.get(true);
        res.render('admin/settings/widgets', {
            title: 'Nút liên hệ nổi',
            s,
            layout: 'layouts/admin'
        });
    } catch (error) {
        next(error);
    }
};

/**
 * [POST] /admin/settings/widgets
 */
const saveWidgets = async (req, res, next) => {
    try {
        for (const key of Object.keys(widgetSettings.KEYS)) {
            const field = key.replace('widget.', '');
            const value = req.body[field] === 'on' ? 'true' : 'false';
            await prisma.setting.upsert({
                where: { key },
                update: { value },
                create: { key, value, group_key: 'widget', description: WIDGET_DESC[key] }
            });
        }
        widgetSettings.invalidate();
        req.flash('success_msg', 'Đã lưu cài đặt nút liên hệ nổi.');
        res.redirect('/admin/settings/widgets');
    } catch (error) {
        next(error);
    }
};

module.exports = {
    renderPagesList,
    renderEditPage,
    updatePage,
    renderWidgets,
    saveWidgets
};
