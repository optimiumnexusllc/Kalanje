-- Rôle des comptes élèves / étudiants / apprenants (espace élève). Migration isolée : une valeur d'énumération
-- ajoutée ne peut pas être utilisée dans la même transaction.
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'STUDENT';
--> statement-breakpoint
ALTER TYPE "payment_method" ADD VALUE IF NOT EXISTS 'CARTE';
