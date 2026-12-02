// Import express.js and the app's authentication dependencies
const express = require("express");
const cookieParser = require("cookie-parser");
const session = require("express-session");
const crypto = require("crypto");
require("dotenv").config();

// Create express app
var app = express();

// Configure Pug templates
app.set("views", "app/views");
app.set("view engine", "pug");

// Parse forms, serve static files, and manage session cookies
app.use(express.urlencoded({ extended: true, limit: '20kb' }));
app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());
app.use(express.static("static"));

const { User } = require('./models/user');
const { Expense } = require('./models/expense');
const { Category } = require('./models/category');
const { Budget } = require('./models/budget');

const sessionSecret = process.env.SESSION_SECRET ||
    (process.env.NODE_ENV === 'production' ? null : crypto.randomBytes(48).toString('hex'));
if (!sessionSecret) throw new Error('SESSION_SECRET must be set when NODE_ENV=production');

const sessionCookieName = 'pennywise.sid';
app.use(session({
    name: sessionCookieName,
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 1000 * 60 * 60 * 24
    }
}));

app.use(function(req, res, next) {
    res.locals.currentUser = req.session.user || null;
    res.locals.loggedIn = Boolean(req.session.user);
    res.locals.isAdmin = Boolean(req.session.user && req.session.user.role === 'admin');
    next();
});

function requireLogin(req, res, next) {
    if (!req.session.user) return res.redirect('/login');
    next();
}

function requireAdmin(req, res, next) {
    if (!req.session.user) return res.redirect('/login');
    if (req.session.user.role !== 'admin') return res.status(403).render('access-denied', { title: 'Admin access required' });
    next();
}

function scopeFor(req) {
    return { userId: req.session.user.id, isAdmin: req.session.user.role === 'admin' };
}

function ownerScopeFor(req) {
    return { userId: req.session.user.id, isAdmin: false };
}

function parseRecordId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function regenerateSession(req) {
    return new Promise((resolve, reject) => {
        req.session.regenerate(error => error ? reject(error) : resolve());
    });
}

function saveSession(req) {
    return new Promise((resolve, reject) => {
        req.session.save(error => error ? reject(error) : resolve());
    });
}

const paymentMethods = ['Card', 'Cash', 'Bank transfer', 'Direct debit', 'Contactless', 'Other'];

function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validateFilters(query) {
    if ((query.from && !validDate(query.from)) || (query.to && !validDate(query.to))) return 'Enter valid dates for your filters.';
    if (query.from && query.to && query.from > query.to) return 'The start date must be on or before the end date.';
    if (query.min !== undefined && query.min !== '' && (!Number.isFinite(Number(query.min)) || Number(query.min) < 0)) return 'Minimum amount must be zero or more.';
    if (query.max !== undefined && query.max !== '' && (!Number.isFinite(Number(query.max)) || Number(query.max) < 0)) return 'Maximum amount must be zero or more.';
    if (query.min && query.max && Number(query.min) > Number(query.max)) return 'Minimum amount must not exceed maximum amount.';
    if (query.category && !Number.isSafeInteger(Number(query.category))) return 'Choose a valid category filter.';
    return null;
}

function expenseInput(body) {
    return {
        title: String(body.title || '').trim(),
        categoryId: Number(body.category_id),
        amount: Number(body.amount),
        spentOn: String(body.spent_on || ''),
        paymentMethod: String(body.payment_method || ''),
        notes: String(body.notes || '').trim()
    };
}

async function validateExpense(input, scope) {
    if (!input.title || input.title.length > 160) return 'Enter a description up to 160 characters.';
    if (!Number.isFinite(input.amount) || input.amount <= 0 || Math.round(input.amount * 100) !== input.amount * 100) return 'Enter an amount greater than £0 with up to two decimal places.';
    if (!validDate(input.spentOn)) return 'Enter a valid expense date.';
    if (!paymentMethods.includes(input.paymentMethod)) return 'Choose a valid payment method.';
    if (input.notes.length > 500) return 'Notes must be 500 characters or fewer.';
    if (!Number.isInteger(input.categoryId) || !(await Category.findById(input.categoryId, scope))) return 'Choose a valid category.';
    return null;
}

async function renderExpenseForm(res, options) {
    const categories = await Category.findAll(options.scope);
    return res.status(options.status || 200).render('expense-form', {
        title: options.title,
        heading: options.heading,
        action: options.action,
        expense: options.expense || {},
        categories,
        paymentMethods,
        error: options.error || null
    });
}

// Public home page
app.get("/", function(req, res) {
    res.render("index", { title: "Pennywise | Spend with clarity" });
});

// Login and registration pages
app.get("/login", function(req, res) {
    res.render("login", {
        title: "Sign in | Pennywise",
        error: req.query.error ? 'Your email or password was not recognised.' : null,
        success: req.query.registered ? 'Your account is ready. Please sign in.' : null
    });
});

app.get("/register", function(req, res) {
    res.render("register", { title: "Create account | Pennywise", error: null, values: {} });
});

app.post("/register", async function(req, res) {
    const fullName = String(req.body.full_name || '').trim();
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirm_password || '');
    const form = { title: 'Create account | Pennywise', values: { full_name: fullName, username, email } };

    if (!fullName || fullName.length > 120 || !/^[a-zA-Z0-9_]{3,30}$/.test(username) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 ||
        Buffer.byteLength(password, 'utf8') > 72 || password !== confirmPassword || req.body.terms !== 'on') {
        return res.status(400).render('register', {
            ...form,
            error: 'Check your details, accept the terms, and use a valid email, a 3–30 character username, and matching passwords of at least 8 characters.'
        });
    }

    try {
        await User.create({ fullName, username, email, password });
        res.redirect('/login?registered=1');
    } catch (error) {
        const message = error.code === 'ER_DUP_ENTRY'
            ? 'That email address or username is already registered.'
            : 'We could not create your account. Please try again.';
        if (error.code !== 'ER_DUP_ENTRY') console.error('Registration failed:', error);
        res.status(error.code === 'ER_DUP_ENTRY' ? 409 : 500).render('register', { ...form, error: message });
    }
});

app.post("/authenticate", async function(req, res) {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!email || !password) {
        return res.status(400).render('login', { title: 'Sign in | Pennywise', email, error: 'Enter your email address and password.' });
    }
    try {
        const user = await User.findByEmail(email);
        if (!user || !(await user.authenticate(password))) {
            return res.status(401).render('login', { title: 'Sign in | Pennywise', email, error: 'Your email or password was not recognised.' });
        }
        await regenerateSession(req);
        req.session.user = user.toSessionUser();
        req.session.uid = user.id;
        req.session.loggedIn = true;
        await saveSession(req);
        res.redirect(user.role === 'admin' ? '/admin' : '/dashboard');
    } catch (error) {
        console.error('Login failed:', error);
        res.status(500).render('login', { title: 'Sign in | Pennywise', email, error: 'We could not sign you in. Please try again.' });
    }
});

app.post('/logout', function(req, res) {
    req.session.destroy(function(error) {
        if (error) {
            console.error('Logout failed:', error);
            return res.status(500).send('Unable to sign out right now.');
        }
        res.clearCookie(sessionCookieName, {
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production'
        });
        res.redirect('/');
    });
});

// Admin dashboard and account role management.
app.get('/admin', requireAdmin, async function(req, res) {
    try {
        const [summary, users] = await Promise.all([
            User.getAdminSummary(),
            User.findAllWithStats()
        ]);
        res.render('admin', {
            title: 'Admin panel | Pennywise',
            summary,
            users,
            success: req.query.success || null,
            error: req.query.error || null
        });
    } catch (error) {
        console.error('Admin dashboard failed:', error);
        res.status(500).send('The admin panel is unavailable. Check the database configuration.');
    }
});

app.post('/admin/users/:id/role', requireAdmin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    const role = String(req.body.role || '');
    if (!id || !Object.values(User.ROLES).includes(role)) {
        return res.redirect('/admin?error=Choose+a+valid+account+role');
    }

    try {
        const user = await User.findById(id);
        if (!user) return res.status(404).render('not-found', { title: 'User not found' });
        if (id === Number(req.session.user.id) && role !== 'admin') {
            return res.redirect('/admin?error=You+cannot+remove+your+own+admin+access');
        }
        if (user.role === 'admin' && role === 'user' && await User.countAdmins() <= 1) {
            return res.redirect('/admin?error=At+least+one+admin+account+is+required');
        }

        await user.setRole(role);
        res.redirect('/admin?success=Account+role+updated');
    } catch (error) {
        console.error('Admin role update failed:', error);
        res.redirect('/admin?error=The+account+role+could+not+be+updated');
    }
});

// Dashboard with search, filters, summary, and latest transactions
app.get('/dashboard', requireLogin, async function(req, res) {
    try {
        const filterError = validateFilters(req.query);
        const filters = { ...req.query };
        if (filterError) {
            delete filters.from; delete filters.to; delete filters.min; delete filters.max; delete filters.category;
        }
        const scope = scopeFor(req);
        const [categories, expenses, totals, budgets] = await Promise.all([
            Category.findAll(scope.isAdmin ? { ...scope, allOwners: true } : scope),
            Expense.findAll(filters, scope),
            Expense.summary(filters, scope),
            Budget.findAll(ownerScopeFor(req))
        ]);
        res.render('dashboard', {
            title: 'Dashboard | Pennywise', categories, expenses, totals, budgets,
            filters: req.query, filterError,
            exportUrl: `/expenses/export.csv${Object.keys(req.query).length ? `?${new URLSearchParams(req.query).toString()}` : ''}`,
            sortOptions: [
                { value: 'newest', label: 'Newest first' },
                { value: 'oldest', label: 'Oldest first' },
                { value: 'amount_high', label: 'Amount: high to low' },
                { value: 'amount_low', label: 'Amount: low to high' }
            ],
            success: req.query.success || null
        });
    } catch (error) {
        console.error('Dashboard load failed:', error);
        res.status(500).send('Dashboard data is unavailable. Check the database configuration.');
    }
});

// Expense CRUD: create, list, details, edit, update, delete, and filtered CSV export
app.get('/expenses/export.csv', requireLogin, async function(req, res) {
    try {
        const filterError = validateFilters(req.query);
        if (filterError) return res.status(400).send(filterError);
        const expenses = await Expense.findAll(req.query, scopeFor(req));
        const cell = value => {
            let text = String(value == null ? '' : value);
            if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
            return `"${text.replace(/"/g, '""')}"`;
        };
        const csv = [
            ['Description', 'Category', 'Date', 'Payment method', 'Amount GBP', 'Notes'].map(cell).join(','),
            ...expenses.map(row => [row.title, row.category, row.spent_on instanceof Date ? row.spent_on.toISOString().slice(0, 10) : String(row.spent_on).slice(0, 10), row.payment_method, Number(row.amount).toFixed(2), row.notes].map(cell).join(','))
        ];
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="pennywise-expenses.csv"');
        res.send('\uFEFF' + csv.join('\r\n'));
    } catch (error) {
        console.error('CSV export failed:', error);
        res.status(500).send('The CSV export could not be created.');
    }
});

app.get('/expenses/new', requireLogin, async function(req, res) {
    try {
        await renderExpenseForm(res, { title: 'Add expense | Pennywise', heading: 'Add an expense', action: '/expenses', scope: scopeFor(req) });
    } catch (error) {
        console.error('Expense form failed:', error);
        res.status(500).send('The expense form is unavailable.');
    }
});

app.post('/expenses', requireLogin, async function(req, res) {
    try {
        const input = expenseInput(req.body);
        const scope = scopeFor(req);
        const error = await validateExpense(input, scope);
        if (error) return await renderExpenseForm(res, {
            title: 'Add expense | Pennywise', heading: 'Add an expense', action: '/expenses', expense: req.body, error, status: 400, scope
        });
        await Expense.create(input, req.session.user.id);
        res.redirect('/dashboard?success=Expense+added');
    } catch (dbError) {
        console.error('Expense create failed:', dbError);
        return renderExpenseForm(res, {
            title: 'Add expense | Pennywise', heading: 'Add an expense', action: '/expenses', expense: req.body,
            error: 'The expense could not be saved. Please try again.', status: 500, scope: scopeFor(req)
        });
    }
});

app.get('/expenses/:id/edit', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Expense not found' });
    try {
        const scope = scopeFor(req);
        const expense = await Expense.findById(id, scope);
        if (!expense) return res.status(404).render('not-found', { title: 'Expense not found' });
        const categoryScope = { userId: expense.user_id };
        expense.spent_on = expense.spent_on instanceof Date ? expense.spent_on.toISOString().slice(0, 10) : String(expense.spent_on).slice(0, 10);
        return renderExpenseForm(res, {
            title: 'Edit expense | Pennywise', heading: 'Edit expense',
            action: `/expenses/${expense.id}/update`, expense, scope: categoryScope
        });
    } catch (error) {
        console.error('Expense edit form failed:', error);
        res.status(500).send('The edit form is unavailable.');
    }
});

app.post('/expenses/:id/update', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Expense not found' });
    const scope = scopeFor(req);
    let categoryScope = { userId: scope.userId };
    try {
        const existing = await Expense.findById(id, scope);
        if (!existing) return res.status(404).render('not-found', { title: 'Expense not found' });
        categoryScope = { userId: existing.user_id };
        const input = expenseInput(req.body);
        const error = await validateExpense(input, categoryScope);
        if (error) return renderExpenseForm(res, {
            title: 'Edit expense | Pennywise', heading: 'Edit expense', action: `/expenses/${id}/update`,
            expense: { ...req.body, id }, error, status: 400, scope: categoryScope
        });
        if (!await Expense.update(id, input, scope)) return res.status(404).render('not-found', { title: 'Expense not found' });
        res.redirect(`/expenses/${id}`);
    } catch (dbError) {
        console.error('Expense update failed:', dbError);
        return renderExpenseForm(res, {
            title: 'Edit expense | Pennywise', heading: 'Edit expense', action: `/expenses/${id}/update`,
            expense: { ...req.body, id }, error: 'The expense could not be updated. Please try again.', status: 500, scope: categoryScope
        });
    }
});

app.get('/expenses/:id/delete', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Expense not found' });
    try {
        const expense = await Expense.findById(id, scopeFor(req));
        if (!expense) return res.status(404).render('not-found', { title: 'Expense not found' });
        res.render('expense-delete', { title: 'Delete expense | Pennywise', expense });
    } catch (error) {
        console.error('Expense delete confirmation failed:', error);
        res.status(500).send('The confirmation page is unavailable.');
    }
});

app.post('/expenses/:id/delete', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Expense not found' });
    try {
        if (!await Expense.delete(id, scopeFor(req))) return res.status(404).render('not-found', { title: 'Expense not found' });
        res.redirect('/dashboard?success=Expense+deleted');
    } catch (error) {
        console.error('Expense delete failed:', error);
        res.status(500).send('The expense could not be deleted.');
    }
});

app.get('/expenses/:id', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Expense not found' });
    try {
        const expense = await Expense.findById(id, scopeFor(req));
        if (!expense) return res.status(404).render('not-found', { title: 'Expense not found' });
        res.render('detail', { title: `${expense.title} | Pennywise`, expense });
    } catch (error) {
        console.error('Expense detail load failed:', error);
        res.status(500).send('Expense details are unavailable.');
    }
});

// Each signed-in user can manage categories created by their account.
app.get('/categories', requireLogin, async function(req, res) {
    try {
        const categories = await Category.findAllWithTotals(scopeFor(req));
        res.render('categories', { title: 'Categories | Pennywise', categories, success: req.query.success || null, error: req.query.error || null });
    } catch (error) {
        console.error('Category list failed:', error);
        res.status(500).send('Categories are unavailable.');
    }
});

app.get('/categories/new', requireLogin, async function(req, res) {
    res.render('category-form', { title: 'Add category | Pennywise', heading: 'Add a category', action: '/categories', category: {}, error: null });
});

app.post('/categories', requireLogin, async function(req, res) {
    const category = { name: String(req.body.name || '').trim(), color: String(req.body.color || '') };
    const error = !category.name || category.name.length > 80 ? 'Enter a category name up to 80 characters.' :
        !/^#[0-9a-fA-F]{6}$/.test(category.color) ? 'Choose a valid category colour.' : null;
    if (error) return res.status(400).render('category-form', { title: 'Add category | Pennywise', heading: 'Add a category', action: '/categories', category, error });
    try {
        await Category.create(category, req.session.user.id);
        res.redirect('/categories?success=Category+added');
    } catch (dbError) {
        const message = dbError.code === 'ER_DUP_ENTRY' ? 'A category with that name already exists.' : 'The category could not be saved.';
        res.status(dbError.code === 'ER_DUP_ENTRY' ? 409 : 500).render('category-form', { title: 'Add category | Pennywise', heading: 'Add a category', action: '/categories', category, error: message });
    }
});

app.get('/categories/:id/edit', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Category not found' });
    try {
        const category = await Category.findById(id, scopeFor(req));
        if (!category) return res.status(404).render('not-found', { title: 'Category not found' });
        res.render('category-form', { title: 'Edit category | Pennywise', heading: 'Edit category', action: `/categories/${category.id}/update`, category, error: null });
    } catch (error) {
        console.error('Category edit form failed:', error);
        res.status(500).send('The category form is unavailable.');
    }
});

app.post('/categories/:id/update', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Category not found' });
    const category = { name: String(req.body.name || '').trim(), color: String(req.body.color || '') };
    const error = !category.name || category.name.length > 80 ? 'Enter a category name up to 80 characters.' :
        !/^#[0-9a-fA-F]{6}$/.test(category.color) ? 'Choose a valid category colour.' : null;
    if (error) return res.status(400).render('category-form', { title: 'Edit category | Pennywise', heading: 'Edit category', action: `/categories/${id}/update`, category: { ...category, id }, error });
    try {
        if (!await Category.update(id, category, req.session.user.id)) return res.status(404).render('not-found', { title: 'Category not found' });
        res.redirect('/categories?success=Category+updated');
    } catch (dbError) {
        const message = dbError.code === 'ER_DUP_ENTRY' ? 'A category with that name already exists.' : 'The category could not be updated.';
        res.status(dbError.code === 'ER_DUP_ENTRY' ? 409 : 500).render('category-form', { title: 'Edit category | Pennywise', heading: 'Edit category', action: `/categories/${id}/update`, category: { ...category, id }, error: message });
    }
});

app.get('/categories/:id/delete', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Category not found' });
    try {
        const category = await Category.findById(id, scopeFor(req));
        if (!category) return res.status(404).render('not-found', { title: 'Category not found' });
        res.render('category-delete', { title: 'Delete category | Pennywise', category });
    } catch (error) {
        console.error('Category delete confirmation failed:', error);
        res.status(500).send('The confirmation page is unavailable.');
    }
});

app.post('/categories/:id/delete', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Category not found' });
    try {
        const result = await Category.delete(id, req.session.user.id);
        if (result.inUse) return res.redirect('/categories?error=Category+is+used+by+expenses+or+budgets');
        if (!result.deleted) return res.status(404).render('not-found', { title: 'Category not found' });
        res.redirect('/categories?success=Category+deleted');
    } catch (error) {
        console.error('Category delete failed:', error);
        res.status(500).send('The category could not be deleted.');
    }
});

// Budget CRUD is scoped to the signed-in owner (administrators can manage all).
app.get('/budgets', requireLogin, async function(req, res) {
    try {
        const budgets = await Budget.findAll(ownerScopeFor(req));
        res.render('budgets', { title: 'Budgets | Pennywise', budgets, success: req.query.success || null });
    } catch (error) {
        console.error('Budget list failed:', error);
        res.status(500).send('Budgets are unavailable.');
    }
});

app.get('/budgets/new', requireLogin, async function(req, res) {
    try {
        const categories = await Category.findAll(scopeFor(req));
        res.render('budget-form', { title: 'Add budget | Pennywise', heading: 'Add a budget', action: '/budgets', categories, budget: {}, error: null });
    } catch (error) {
        console.error('New budget form failed:', error);
        res.status(500).send('The budget form is unavailable.');
    }
});

app.post('/budgets', requireLogin, async function(req, res) {
    try {
        const categories = await Category.findAll(scopeFor(req));
        const requestedMonth = String(req.body.month_start || '');
        const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth);
        const budget = { categoryId: Number(req.body.category_id), monthStart: validMonth ? `${requestedMonth}-01` : '', monthValue: requestedMonth, amount: Number(req.body.amount) };
        const error = !Number.isInteger(budget.categoryId) || !(await Category.findById(budget.categoryId, scopeFor(req))) ? 'Choose a valid category.' :
            !validMonth ? 'Choose a valid month.' :
            !Number.isFinite(budget.amount) || budget.amount <= 0 || Math.round(budget.amount * 100) !== budget.amount * 100 ? 'Enter a budget greater than £0 with up to two decimal places.' : null;
        if (error) return res.status(400).render('budget-form', { title: 'Add budget | Pennywise', heading: 'Add a budget', action: '/budgets', categories, budget: req.body, error });
        await Budget.create(budget, req.session.user.id);
        res.redirect('/budgets?success=Budget+added');
    } catch (dbError) {
        const categories = await Category.findAll(scopeFor(req)).catch(() => []);
        const message = dbError.code === 'ER_DUP_ENTRY' ? 'A budget already exists for that category and month.' : 'The budget could not be saved.';
        res.status(dbError.code === 'ER_DUP_ENTRY' ? 409 : 500).render('budget-form', { title: 'Add budget | Pennywise', heading: 'Add a budget', action: '/budgets', categories, budget: req.body, error: message });
    }
});

app.get('/budgets/:id/edit', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Budget not found' });
    try {
        const budget = await Budget.findById(id, ownerScopeFor(req));
        if (!budget) return res.status(404).render('not-found', { title: 'Budget not found' });
        const categories = await Category.findAll({ userId: budget.user_id });
        const monthStart = budget.month_start instanceof Date ? budget.month_start.toISOString().slice(0, 7) : String(budget.month_start).slice(0, 7);
        res.render('budget-form', { title: 'Edit budget | Pennywise', heading: 'Edit budget', action: `/budgets/${budget.id}/update`, categories, budget: { ...budget, monthStart }, error: null });
    } catch (error) {
        console.error('Budget edit form failed:', error);
        res.status(500).send('The budget form is unavailable.');
    }
});

app.post('/budgets/:id/update', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Budget not found' });
    let categoryScope = scopeFor(req);
    try {
        const existing = await Budget.findById(id, ownerScopeFor(req));
        if (!existing) return res.status(404).render('not-found', { title: 'Budget not found' });
        categoryScope = { userId: existing.user_id };
        const categories = await Category.findAll(categoryScope);
        const requestedMonth = String(req.body.month_start || '');
        const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth);
        const budget = { categoryId: Number(req.body.category_id), monthStart: validMonth ? `${requestedMonth}-01` : '', monthValue: requestedMonth, amount: Number(req.body.amount) };
        const error = !Number.isInteger(budget.categoryId) || !(await Category.findById(budget.categoryId, categoryScope)) ? 'Choose a valid category.' :
            !validMonth ? 'Choose a valid month.' :
            !Number.isFinite(budget.amount) || budget.amount <= 0 || Math.round(budget.amount * 100) !== budget.amount * 100 ? 'Enter a budget greater than £0 with up to two decimal places.' : null;
        if (error) return res.status(400).render('budget-form', { title: 'Edit budget | Pennywise', heading: 'Edit budget', action: `/budgets/${id}/update`, categories, budget: { ...req.body, id }, error });
        if (!await Budget.update(id, budget, ownerScopeFor(req))) return res.status(404).render('not-found', { title: 'Budget not found' });
        res.redirect('/budgets?success=Budget+updated');
    } catch (dbError) {
        const categories = await Category.findAll(categoryScope).catch(() => []);
        const message = dbError.code === 'ER_DUP_ENTRY' ? 'A budget already exists for that category and month.' : 'The budget could not be updated.';
        res.status(dbError.code === 'ER_DUP_ENTRY' ? 409 : 500).render('budget-form', { title: 'Edit budget | Pennywise', heading: 'Edit budget', action: `/budgets/${id}/update`, categories, budget: { ...req.body, id }, error: message });
    }
});

app.get('/budgets/:id/delete', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Budget not found' });
    try {
        const budget = await Budget.findById(id, ownerScopeFor(req));
        if (!budget) return res.status(404).render('not-found', { title: 'Budget not found' });
        res.render('budget-delete', { title: 'Delete budget | Pennywise', budget });
    } catch (error) {
        console.error('Budget delete confirmation failed:', error);
        res.status(500).send('The confirmation page is unavailable.');
    }
});

app.post('/budgets/:id/delete', requireLogin, async function(req, res) {
    const id = parseRecordId(req.params.id);
    if (!id) return res.status(404).render('not-found', { title: 'Budget not found' });
    try {
        if (!await Budget.delete(id, ownerScopeFor(req))) return res.status(404).render('not-found', { title: 'Budget not found' });
        res.redirect('/budgets?success=Budget+deleted');
    } catch (error) {
        console.error('Budget delete failed:', error);
        res.status(500).send('The budget could not be deleted.');
    }
});

app.get('/reports', requireLogin, async function(req, res) {
    try {
        const scope = ownerScopeFor(req);
        const [reports, monthly] = await Promise.all([Expense.categorySummary(scope), Expense.monthlySummary(scope)]);
        res.render('reports', { title: 'Reports | Pennywise', reports, monthly });
    } catch (error) {
        console.error('Report load failed:', error);
        res.status(500).send('Reports are unavailable.');
    }
});

// Start server on port 3000
app.listen(3000, function() {
    console.log('Server running at http://127.0.0.1:3000/');
});
