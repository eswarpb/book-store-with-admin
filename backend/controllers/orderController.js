import orderModel from "../models/orderModel.js"
import userModel from "../models/uesrModel.js"
import productModel from "../models/productModel.js"
import { isObjectIdOrHexString } from "mongoose"
import Stripe from "stripe"


const currency='inr'
const deliveryCharges=150

const stripe=new Stripe(process.env.STRIPE_KEY)

const placeOrder=async(req,res)=>{
    try{
        const {userId,items,amount,address}=req.body
        
        const orderData={
            userId,
            items,
            amount,
            address,
            paymentMethod:"COD",
            payment:false,
            date:Date.now()
        }
        const newOrder =new orderModel(orderData)
        await newOrder.save()
        await userModel.findByIdAndUpdate(userId,{cartData:{}})
        res.json({success:true,message:"Order placed"})

    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
        
    }
}

const placeOrderStripe=async(req,res)=>{
    try{
        const {userId,items,address}=req.body
        const {origin}=req.headers

        if (!isObjectIdOrHexString(userId) || !Array.isArray(items) || !items.length ||
            items.some(item => !isObjectIdOrHexString(item?._id) ||
                !Number.isSafeInteger(item.quantity) || item.quantity < 1)){
            return res.json({success:false,message:"Invalid checkout items"})
        }

        const products=await productModel.find({_id:{$in:items.map(item => item._id)}}).lean()
        const productsById=new Map(products.map(product => [String(product._id),product]))
        const orderItems=items.map(({_id,quantity})=>{
            const product=productsById.get(_id.toLowerCase())
            if (!product || !Number.isFinite(product.price) || product.price < 0){
                throw new Error("A checkout item is no longer available")
            }
            return {...product,quantity}
        })
        const line_items=orderItems.map(({name,price,quantity})=>({
            price_data:{
                currency,
                product_data:{name},
                unit_amount:Math.round(price*100)
            },
            quantity
        }))
        line_items.push({
            price_data:{
                currency,
                product_data:{name:'Delivery Charges'},
                unit_amount:deliveryCharges*100
            },
            quantity:1
        })
        const amountTotal=line_items.reduce((total,item)=>total+item.price_data.unit_amount*item.quantity,0)
        if (!Number.isSafeInteger(amountTotal)){
            return res.json({success:false,message:"Invalid checkout amount"})
        }
        const newOrder=new orderModel({
            userId,
            items:orderItems,
            amount:amountTotal/100,
            address,
            paymentMethod:"Stripe",
            payment:false,
            date:Date.now()
        })
        await newOrder.validate()

        const session=await stripe.checkout.sessions.create({
            success_url:`${origin}/verify?orderId=${newOrder._id}`,
            cancel_url:`${origin}/cart`,
            client_reference_id:String(newOrder._id),
            metadata:{userId},
            adaptive_pricing:{enabled:false},
            line_items,
            mode:'payment'
        })
        newOrder.stripeSessionId=session.id
        await newOrder.save()
        res.json({success:true,session_url:session.url})
    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
    }
}

const verifyStripe=async(req,res)=>{
    const {orderId,userId}=req.body
    try{
        if (typeof orderId !== "string" || !isObjectIdOrHexString(orderId) ||
            !isObjectIdOrHexString(userId)){
            return res.json({success:false})
        }

        const ownership={_id:orderId,userId,paymentMethod:"Stripe"}
        const order=await orderModel.findOne(ownership).select("+stripeSessionId")
        if (!order?.stripeSessionId){
            return res.json({success:false})
        }
        if (order.payment){
            return res.json({success:true,cartCleared:false})
        }

        const session=await stripe.checkout.sessions.retrieve(order.stripeSessionId)
        if (session.id !== order.stripeSessionId || session.mode !== "payment" ||
            session.status !== "complete" || session.payment_status !== "paid" ||
            session.client_reference_id !== String(order._id) || session.metadata?.userId !== userId ||
            session.currency !== currency || session.amount_total !== Math.round(order.amount*100)){
            return res.json({success:false})
        }

        const boundOrder={...ownership,stripeSessionId:order.stripeSessionId}
        const result=await orderModel.updateOne({...boundOrder,payment:false},{$set:{payment:true}})
        if (!result.modifiedCount){
            const paidOrder=await orderModel.exists({...boundOrder,payment:true})
            return res.json({success:Boolean(paidOrder),cartCleared:false})
        }
        await userModel.findByIdAndUpdate(userId,{cartData:{}})
        res.json({success:true,cartCleared:true})
    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
    }
}

const allOrders=async(req,res)=>{
    try{
        const orders=await orderModel.find({})
        res.json({success:true,orders})


    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
        
    }
}


const userOrders=async(req,res)=>{
    try{
        const {userId}=req.body
        const orders=await orderModel.find({userId})
        res.json({success:true,orders})

    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
        
    }
}
const UpdateStatus=async(req,res)=>{
    try{
        const {orderId,status}=req.body
        await orderModel.findByIdAndUpdate(orderId,{status})
        res.json({success:true,message:'Status Upadated'})

    }
    catch(error){
        console.log(error)
        res.json({success:false,message:error.message})
        
    }
}


export {placeOrder,placeOrderStripe,allOrders,userOrders,verifyStripe,UpdateStatus}