export class CreateUserDto
{
    tg_id:string;
    webkey:string;
    active:boolean;
    proxy:string;
    leverage:number;
    min_spread:number;
    max_spread?:number;
    value_in_position:number;// поза в долларах * leverage
    mcap:number;
    liquidity:number;
    vol_5m?:number;
    vol_1h?:number;
    whitelist_enabled?:boolean;
    vol_24h?:number;
    take_profit?:number;
    stop_loss?:number;
    max_count_positions?:number;
    max_diff?:number;
    type_open_position?:number;
    fill_margin:boolean;
}