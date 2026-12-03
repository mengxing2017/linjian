fn main() {
    // Stable sqlx::migrate! does not itself track directory/file edits.
    println!("cargo:rerun-if-changed=migrations");
}
