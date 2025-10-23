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
    vol_24h?:number;
}