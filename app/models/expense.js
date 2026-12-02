const db = require('../services/db');

const SORTS = Object.freeze({
    newest: 'e.spent_on DESC, e.id DESC',
    oldest: 'e.spent_on ASC, e.id ASC',
    amount_high: 'e.amount DESC, e.spent_on DESC',
    amount_low: 'e.amount ASC, e.spent_on DESC'
});

function buildFilters(filters = {}, scope = {}) {
    const conditions = ['1=1'];
    const params = [];
    if (!scope.isAdmin) {
        conditions.push('e.user_id = ?');
        params.push(scope.userId);
    }
    const search = String(filters.search || '').trim();
    if (search) {
        conditions.push('(e.title LIKE ? OR e.notes LIKE ? OR c.name LIKE ?)');
        const term = `%${search}%`;
        params.push(term, term, term);
    }
    if (filters.category) { conditions.push('e.category_id = ?'); params.push(Number(filters.category)); }
    if (filters.from) { conditions.push('e.spent_on >= ?'); params.push(filters.from); }
    if (filters.to) { conditions.push('e.spent_on <= ?'); params.push(filters.to); }
    if (filters.min !== undefined && filters.min !== '') { conditions.push('e.amount >= ?'); params.push(Number(filters.min)); }
    if (filters.max !== undefined && filters.max !== '') { conditions.push('e.amount <= ?'); params.push(Number(filters.max)); }
    return { where: conditions.join(' AND '), params };
}

class Expense {
    constructor(values = {}) {
        Object.assign(this, values);
    }

    static async findAll(filters = {}, scope = {}) {
        const { where, params } = buildFilters(filters, scope);
        const sort = SORTS[filters.sort] || SORTS.newest;
        const rows = await db.query(`SELECT e.id,e.user_id,e.category_id,e.title,e.amount,e.spent_on,
            e.payment_method,e.notes,
            c.name AS category,c.color,u.full_name,u.email
            FROM expenses e
            JOIN expense_categories c ON c.id=e.category_id
            JOIN app_users u ON u.id=e.user_id
            WHERE ${where} ORDER BY ${sort}`, params);
        return rows.map(row => new Expense(row));
    }

    static async findById(id, scope = {}) {
        const conditions = ['e.id = ?'];
        const params = [id];
        if (!scope.isAdmin) {
            conditions.push('e.user_id = ?');
            params.push(scope.userId);
        }
        const rows = await db.query(`SELECT e.id,e.user_id,e.category_id,e.title,e.amount,e.spent_on,
            e.payment_method,e.notes,
            c.name AS category,c.color,u.full_name,u.email
            FROM expenses e JOIN expense_categories c ON c.id=e.category_id
            JOIN app_users u ON u.id=e.user_id
            WHERE ${conditions.join(' AND ')} LIMIT 1`, params);
        return rows.length ? new Expense(rows[0]) : null;
    }

    static async create(data, userId) {
        const result = await db.query(`INSERT INTO expenses
            (user_id,category_id,title,amount,spent_on,payment_method,notes)
            VALUES (?,?,?,?,?,?,?)`, [
            userId, data.categoryId, data.title, data.amount, data.spentOn,
            data.paymentMethod, data.notes || null
        ]);
        return this.findById(result.insertId, { userId });
    }

    static async update(id, data, scope = {}) {
        const ownerCondition = scope.isAdmin ? '' : ' AND user_id = ?';
        const params = [data.categoryId, data.title, data.amount, data.spentOn,
            data.paymentMethod, data.notes || null, id];
        if (!scope.isAdmin) params.push(scope.userId);
        await db.query(`UPDATE expenses SET category_id=?,title=?,amount=?,spent_on=?,
            payment_method=?,notes=? WHERE id=?${ownerCondition}`, params);
        return Boolean(await this.findById(id, scope));
    }

    static async delete(id, scope = {}) {
        const ownerCondition = scope.isAdmin ? '' : ' AND user_id = ?';
        const params = [id];
        if (!scope.isAdmin) params.push(scope.userId);
        const result = await db.query(`DELETE FROM expenses WHERE id=?${ownerCondition}`, params);
        return result.affectedRows > 0;
    }

    async update(data, scope = {}) {
        return Expense.update(this.id, data, scope);
    }

    async remove(scope = {}) {
        return Expense.delete(this.id, scope);
    }

    static async summary(filters = {}, scope = {}) {
        const { where, params } = buildFilters(filters, scope);
        const rows = await db.query(`SELECT COALESCE(SUM(e.amount),0) AS spent, COUNT(*) AS count
            FROM expenses e JOIN expense_categories c ON c.id=e.category_id
            JOIN app_users u ON u.id=e.user_id WHERE ${where}`, params);
        return rows[0];
    }

    static async categorySummary(scope = {}) {
        const expenseOwnerCondition = scope.isAdmin ? '' : ' AND e.user_id = ?';
        const categoryOwnerCondition = scope.isAdmin ? '' : 'WHERE c.created_by = ?';
        const params = scope.isAdmin ? [] : [scope.userId, scope.userId];
        return db.query(`SELECT c.id,c.name AS category,c.color,COUNT(e.id) AS count,
            COALESCE(SUM(e.amount),0) AS total
            FROM expense_categories c LEFT JOIN expenses e ON e.category_id=c.id${expenseOwnerCondition}
            ${categoryOwnerCondition}
            GROUP BY c.id,c.name,c.color ORDER BY total DESC`, params);
    }

    static async monthlySummary(scope = {}) {
        const conditions = scope.isAdmin ? '' : 'WHERE user_id = ?';
        const params = scope.isAdmin ? [] : [scope.userId];
        return db.query(`SELECT DATE_FORMAT(spent_on,'%Y-%m') AS month,
            SUM(amount) AS total,COUNT(*) AS count FROM expenses ${conditions}
            GROUP BY DATE_FORMAT(spent_on,'%Y-%m') ORDER BY month DESC`, params);
    }
}

module.exports = { Expense, SORTS };
