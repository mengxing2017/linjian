use clap::Parser;
use linjian_api::{config::Config, database, identity::south::adapter::postgres::Repository};

#[derive(Parser)]
struct Arguments {
    #[command(flatten)]
    database: Config,
    #[arg(long)]
    dry_run: bool,
    #[arg(long,default_value_t=100,value_parser=clap::value_parser!(i64).range(1..=500))]
    batch: i64,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args = Arguments::parse();
    let pool = args.database.connect().await?;
    if !args.dry_run {
        database::migrate(&pool).await?;
    }
    let result = Repository(pool.clone())
        .backfill_registration_blocks(args.dry_run, args.batch)
        .await?;
    println!("{result}");
    pool.close().await;
    Ok(())
}
