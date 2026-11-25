const db = require('../services/db');

class Category {
    constructor(values = {}) {
        Object.assign(this, values);
    }

    static async findAllWithTotals(scope = {}) {
        const ownerCondition = scope.isAdmin ? '' : ' AND e.user_id = ?';
        const params = scope.isAdmin ? [] : [scope.userId];
        const rows = await db.query(`SELECT c.id,c.name,c.color,
            COUNT(e.id) AS expense_count,COALESCE(SUM(e.amount),0) AS total
            FROM expense_categories c LEFT JOIN expenses e ON e.category_id=c.id${ownerCondition}
            GROUP BY c.id,c.name,c.color ORDER BY c.name`, params);
        return rows.map(row => new Category(row));
    }

    static async findAll() {
        const rows = await db.query('SELECT id,name,color FROM expense_categories ORDER BY name');
        return rows.map(row => new Category(row));
    }

    static async findById(id) {
        const rows = await db.query('SELECT id,name,color FROM expense_categories WHERE id=? LIMIT 1', [id]);
        return rows.length ? new Category(rows[0]) : null;
    }

    static async create({ name, color }) {
        const result = await db.query('INSERT INTO expense_categories (name,color) VALUES (?,?)', [name, color]);
        return this.findById(result.insertId);
    }

    static async update(id, { name, color }) {
        await db.query('UPDATE expense_categories SET name=?,color=? WHERE id=?', [name, color, id]);
        return Boolean(await this.findById(id));
    }

    static async delete(id) {
        const uses = await db.query('SELECT COUNT(*) AS total FROM expenses WHERE category_id=?', [id]);
        if (Number(uses[0].total) > 0) return { deleted: false, inUse: true };
        const result = await db.query('DELETE FROM expense_categories WHERE id=?', [id]);
        return { deleted: result.affectedRows > 0, inUse: false };
    }

    async update(values) {
        return Category.update(this.id, values);
    }

    async remove() {
        return Category.delete(this.id);
    }
}

module.exports = { Category };
