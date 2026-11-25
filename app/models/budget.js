const db = require('../services/db');

class Budget {
    constructor(values = {}) {
        Object.assign(this, values);
    }

    static async findAll(scope = {}) {
        const where = scope.isAdmin ? '' : 'WHERE b.user_id = ?';
        const params = scope.isAdmin ? [] : [scope.userId];
        const rows = await db.query(`SELECT b.id,b.user_id,b.category_id,b.month_start,b.amount,
            c.name AS category,c.color,u.full_name,
            COALESCE(SUM(CASE WHEN e.spent_on >= b.month_start
                AND e.spent_on < DATE_ADD(b.month_start,INTERVAL 1 MONTH)
                THEN e.amount ELSE 0 END),0) AS used
            FROM budgets b JOIN expense_categories c ON c.id=b.category_id
            JOIN app_users u ON u.id=b.user_id
            LEFT JOIN expenses e ON e.category_id=b.category_id AND e.user_id=b.user_id
            ${where}
            GROUP BY b.id,b.user_id,b.category_id,b.month_start,b.amount,c.name,c.color,u.full_name
            ORDER BY b.month_start DESC,c.name`, params);
        return rows.map(row => new Budget(row));
    }

    static async findById(id, scope = {}) {
        const ownerCondition = scope.isAdmin ? '' : ' AND b.user_id=?';
        const params = [id];
        if (!scope.isAdmin) params.push(scope.userId);
        const rows = await db.query(`SELECT b.id,b.user_id,b.category_id,b.month_start,b.amount,
            c.name AS category,c.color FROM budgets b
            JOIN expense_categories c ON c.id=b.category_id
            WHERE b.id=?${ownerCondition} LIMIT 1`, params);
        return rows.length ? new Budget(rows[0]) : null;
    }

    static async create(data, userId) {
        const result = await db.query(`INSERT INTO budgets (user_id,category_id,month_start,amount)
            VALUES (?,?,?,?)`, [userId, data.categoryId, data.monthStart, data.amount]);
        return this.findById(result.insertId, { userId });
    }

    static async update(id, data, scope = {}) {
        const ownerCondition = scope.isAdmin ? '' : ' AND user_id=?';
        const params = [data.categoryId, data.monthStart, data.amount, id];
        if (!scope.isAdmin) params.push(scope.userId);
        await db.query(`UPDATE budgets SET category_id=?,month_start=?,amount=?
            WHERE id=?${ownerCondition}`, params);
        return Boolean(await this.findById(id, scope));
    }

    static async delete(id, scope = {}) {
        const ownerCondition = scope.isAdmin ? '' : ' AND user_id=?';
        const params = [id];
        if (!scope.isAdmin) params.push(scope.userId);
        const result = await db.query(`DELETE FROM budgets WHERE id=?${ownerCondition}`, params);
        return result.affectedRows > 0;
    }

    async update(values, scope = {}) {
        return Budget.update(this.id, values, scope);
    }

    async remove(scope = {}) {
        return Budget.delete(this.id, scope);
    }
}

module.exports = { Budget };
