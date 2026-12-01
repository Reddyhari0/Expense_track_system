const db = require('../services/db');

class Category {
    constructor(values = {}) {
        Object.assign(this, values);
    }

    static async findAllWithTotals(scope = {}) {
        const rows = await db.query(`SELECT c.id,c.name,c.color,
            c.created_by,u.full_name AS created_by_name,
            COUNT(e.id) AS expense_count,COALESCE(SUM(e.amount),0) AS total
            FROM expense_categories c
            JOIN app_users u ON u.id=c.created_by
            LEFT JOIN expenses e ON e.category_id=c.id AND e.user_id=c.created_by
            WHERE c.created_by=?
            GROUP BY c.id,c.name,c.color,c.created_by,u.full_name
            ORDER BY c.name`, [scope.userId]);
        return rows.map(row => new Category(row));
    }

    static async findAll(scope = {}) {
        const where = scope.allOwners ? '' : 'WHERE created_by=?';
        const params = scope.allOwners ? [] : [scope.userId];
        const rows = await db.query(
            `SELECT id,name,color,created_by FROM expense_categories ${where} ORDER BY name`,
            params
        );
        return rows.map(row => new Category(row));
    }

    static async findById(id, scope = {}) {
        const rows = await db.query(
            'SELECT id,name,color,created_by FROM expense_categories WHERE id=? AND created_by=? LIMIT 1',
            [id, scope.userId]
        );
        return rows.length ? new Category(rows[0]) : null;
    }

    static async create({ name, color }, userId) {
        const result = await db.query(
            'INSERT INTO expense_categories (name,color,created_by) VALUES (?,?,?)',
            [name, color, userId]
        );
        return this.findById(result.insertId, { userId });
    }

    static async update(id, { name, color }, userId) {
        await db.query(
            'UPDATE expense_categories SET name=?,color=? WHERE id=? AND created_by=?',
            [name, color, id, userId]
        );
        return Boolean(await this.findById(id, { userId }));
    }

    static async delete(id, userId) {
        const uses = await db.query(
            `SELECT
                (SELECT COUNT(*) FROM expenses WHERE category_id=? AND user_id=?) +
                (SELECT COUNT(*) FROM budgets WHERE category_id=? AND user_id=?) AS total`,
            [id, userId, id, userId]
        );
        if (Number(uses[0].total) > 0) return { deleted: false, inUse: true };
        const result = await db.query(
            'DELETE FROM expense_categories WHERE id=? AND created_by=?',
            [id, userId]
        );
        return { deleted: result.affectedRows > 0, inUse: false };
    }

    async update(values) {
        return Category.update(this.id, values, this.created_by);
    }

    async remove() {
        return Category.delete(this.id, this.created_by);
    }
}

module.exports = { Category };
