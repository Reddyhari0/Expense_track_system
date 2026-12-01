CREATE TABLE IF NOT EXISTS `app_users` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `full_name` VARCHAR(120) NOT NULL,
  `username` VARCHAR(50) NOT NULL,
  `email` VARCHAR(190) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `role` ENUM('admin', 'user') NOT NULL DEFAULT 'user',
  `created_at` DATE NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `app_users_username_unique` (`username`),
  UNIQUE KEY `app_users_email_unique` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `expense_categories` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `created_by` INT NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  `color` VARCHAR(20) NOT NULL DEFAULT '#6f42c1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `expense_categories_owner_name_unique` (`created_by`, `name`),
  UNIQUE KEY `expense_categories_id_owner_unique` (`id`, `created_by`),
  CONSTRAINT `expense_categories_creator_fk`
    FOREIGN KEY (`created_by`) REFERENCES `app_users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `expenses` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `user_id` INT NOT NULL,
  `category_id` INT NOT NULL,
  `title` VARCHAR(160) NOT NULL,
  `amount` DECIMAL(10, 2) NOT NULL,
  `spent_on` DATE NOT NULL,
  `payment_method` VARCHAR(50) NOT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `expenses_spent_on_index` (`spent_on`),
  KEY `expenses_category_id_index` (`category_id`),
  CONSTRAINT `expenses_user_fk`
    FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`),
  CONSTRAINT `expenses_category_owner_fk`
    FOREIGN KEY (`category_id`, `user_id`)
    REFERENCES `expense_categories` (`id`, `created_by`),
  CONSTRAINT `expenses_amount_positive` CHECK (`amount` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `budgets` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `user_id` INT NOT NULL,
  `category_id` INT NOT NULL,
  `month_start` DATE NOT NULL,
  `amount` DECIMAL(10, 2) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `budgets_user_category_month_unique`
    (`user_id`, `category_id`, `month_start`),
  CONSTRAINT `budgets_user_fk`
    FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `budgets_category_owner_fk`
    FOREIGN KEY (`category_id`, `user_id`)
    REFERENCES `expense_categories` (`id`, `created_by`),
  CONSTRAINT `budgets_amount_positive` CHECK (`amount` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
