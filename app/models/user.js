const db = require('../services/db');
const bcrypt = require('bcryptjs');

class User {
    static ROLES = Object.freeze({ ADMIN: 'admin', USER: 'user' });

    constructor({ id = null, fullName, username, email, passwordHash = null, role = 'user', createdAt = null, updatedAt = null } = {}) {
        this.id = id;
        this.fullName = fullName;
        this.username = username;
        this.email = email;
        this.passwordHash = passwordHash;
        this.role = role;
        this.createdAt = createdAt;
        this.updatedAt = updatedAt;
    }

    static fromRow(row) {
        if (!row) return null;
        return new User({
            id: row.id,
            fullName: row.full_name,
            username: row.username,
            email: row.email,
            passwordHash: row.password_hash,
            role: row.role,
            createdAt: row.created_at,
            updatedAt: row.updated_at
        });
    }

    static async findByEmail(email) {
        const rows = await db.query(
            `SELECT id,full_name,username,email,password_hash,role,created_at,updated_at
             FROM app_users WHERE email = ? LIMIT 1`,
            [email]
        );
        return User.fromRow(rows[0]);
    }

    static async findById(id) {
        const rows = await db.query(
            `SELECT id,full_name,username,email,password_hash,role,created_at,updated_at
             FROM app_users WHERE id = ? LIMIT 1`,
            [id]
        );
        return User.fromRow(rows[0]);
    }

    static async findAllWithStats() {
        const rows = await db.query(`SELECT u.id,u.full_name,u.username,u.email,u.role,u.created_at,
            COUNT(e.id) AS expense_count,COALESCE(SUM(e.amount),0) AS total_spent
            FROM app_users u
            LEFT JOIN expenses e ON e.user_id=u.id
            GROUP BY u.id,u.full_name,u.username,u.email,u.role,u.created_at
            ORDER BY u.created_at DESC,u.id DESC`);
        return rows;
    }

    static async getAdminSummary() {
        const rows = await db.query(`SELECT
            (SELECT COUNT(*) FROM app_users) AS user_count,
            (SELECT COUNT(*) FROM app_users WHERE role='admin') AS admin_count,
            (SELECT COUNT(*) FROM expenses) AS expense_count,
            (SELECT COALESCE(SUM(amount),0) FROM expenses) AS total_spent`);
        return rows[0];
    }

    static async countAdmins() {
        const rows = await db.query("SELECT COUNT(*) AS total FROM app_users WHERE role='admin'");
        return Number(rows[0].total);
    }

    static async create({ fullName, username, email, password }) {
        const passwordHash = await bcrypt.hash(password, 12);
        // Public registration always creates a regular user. Admin roles are assigned separately.
        const result = await db.query(
            `INSERT INTO app_users (full_name,username,email,password_hash,role,created_at)
             VALUES (?,?,?,?, 'user', CURRENT_DATE)`,
            [fullName, username, email, passwordHash]
        );
        return User.findById(result.insertId);
    }

    async authenticate(password) {
        if (!this.passwordHash) return false;
        return bcrypt.compare(password, this.passwordHash);
    }

    async setRole(role) {
        if (!Object.values(User.ROLES).includes(role)) {
            throw new Error('Role must be admin or user.');
        }
        if (!this.id) throw new Error('A saved user is required to change a role.');
        await db.query('UPDATE app_users SET role = ? WHERE id = ?', [role, this.id]);
        this.role = role;
        return this;
    }

    toSessionUser() {
        return {
            id: this.id,
            fullName: this.fullName,
            username: this.username,
            email: this.email,
            role: this.role
        };
    }
}

module.exports = { User };
