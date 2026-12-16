import assert from "node:assert/strict"
import {test} from "node:test"
import Stripe from "stripe"
import orderModel from "../models/orderModel.js"
import productModel from "../models/productModel.js"
import userModel from "../models/uesrModel.js"

process.env.STRIPE_KEY="sk_test_fixture"
const {placeOrderStripe,verifyStripe}=await import("../controllers/orderController.js")
const sessions=Object.getPrototypeOf(new Stripe(process.env.STRIPE_KEY).checkout.sessions)
const userId="65a000000000000000000001"
const productId="65a000000000000000000002"
const sessionId="cs_test_fixture"

async function run(handler,body){
    let result
    await handler({body,headers:{origin:"https://shop.example"}},{json(data){result=data}})
    return result
}

test("checkout persists the provider session and prices the order from the catalog",async t=>{
    t.mock.method(productModel,"find",()=>({
        lean:async()=>[{_id:productId,name:"Catalog book",price:123.45}]
    }))
    const create=t.mock.method(sessions,"create",async()=>({id:sessionId,url:"https://checkout.example"}))
    const save=t.mock.method(orderModel.prototype,"save",async function(){return this})

    const response=await run(placeOrderStripe,{
        userId,items:[{_id:productId,quantity:2,price:1,name:"Browser label"}],
        amount:10,address:{city:"Example"}
    })
    assert.equal(response.success,true)
    const order=save.mock.calls[0].this
    const params=create.mock.calls[0].arguments[0]
    assert.equal(order.stripeSessionId,sessionId)
    assert.equal(order.amount,396.9)
    assert.equal(order.items[0].name,"Catalog book")
    assert.equal(order.payment,false)
    assert.equal(params.line_items[0].price_data.unit_amount,12345)
    assert.equal(params.line_items[1].price_data.unit_amount,15000)
    assert.equal(params.client_reference_id,String(order._id))
    assert.equal(params.metadata.userId,userId)
})

test("verification requires an owned Stripe order and matching provider confirmation",async t=>{
    const orderId="65a000000000000000000003"
    const otherUser="65a000000000000000000004"
    const order={_id:orderId,userId,paymentMethod:"Stripe",payment:false,stripeSessionId:sessionId,amount:396.9}
    const paid={
        id:sessionId,mode:"payment",status:"complete",payment_status:"paid",
        amount_total:39690,currency:"inr",client_reference_id:orderId,metadata:{userId}
    }
    let session=paid
    const matches=filter=>Object.entries(filter).every(([key,value])=>order[key]===value)
    t.mock.method(orderModel,"findOne",filter=>({select:async()=>matches(filter)?{...order}:null}))
    const retrieve=t.mock.method(sessions,"retrieve",async id=>{
        assert.equal(id,sessionId)
        return session
    })
    const update=t.mock.method(orderModel,"updateOne",async (filter,change)=>{
        assert.deepEqual(filter,{_id:orderId,userId,paymentMethod:"Stripe",stripeSessionId:sessionId,payment:false})
        if (!matches(filter)) return {modifiedCount:0}
        Object.assign(order,change.$set)
        return {modifiedCount:1}
    })
    t.mock.method(orderModel,"exists",async filter=>matches(filter)?{_id:orderId}:null)
    const clear=t.mock.method(userModel,"findByIdAndUpdate",async id=>assert.equal(id,userId))

    assert.equal((await run(verifyStripe,{orderId,userId:otherUser})).success,false)
    order.paymentMethod="COD"
    assert.equal((await run(verifyStripe,{orderId,userId})).success,false)
    order.paymentMethod="Stripe"
    delete order.stripeSessionId
    assert.equal((await run(verifyStripe,{orderId,userId})).success,false)
    order.stripeSessionId=sessionId
    assert.equal(retrieve.mock.callCount(),0)

    for (const mismatch of [
        {payment_status:"unpaid"},{status:"open"},{amount_total:39689},{currency:"usd"},
        {client_reference_id:"different-order"},{metadata:{userId:otherUser}},{id:"different-session"}
    ]){
        session={...paid,...mismatch}
        assert.equal((await run(verifyStripe,{orderId,userId})).success,false)
    }
    assert.equal(update.mock.callCount(),0)
    assert.equal(clear.mock.callCount(),0)

    session=paid
    const results=await Promise.all([run(verifyStripe,{orderId,userId}),run(verifyStripe,{orderId,userId})])
    assert.ok(results.every(result=>result.success))
    assert.equal(results.filter(result=>result.cartCleared).length,1)
    assert.equal(order.payment,true)
    assert.deepEqual(await run(verifyStripe,{orderId,userId}),{success:true,cartCleared:false})
    assert.equal(clear.mock.callCount(),1)
})
